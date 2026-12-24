/** An archived or frozen trip offers nothing the database would refuse: walk every space and sheet and look for enabled write controls by role. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, duringTrip, ID, CLAIM_CODE, type Who } from '../support/test'
import type { MockBackend } from '../support/mock'
import { openTripMenuItem } from '../support/app'

const T = `/${ID.tripPlan}`
/** Accessible names that start a write. "Settle"/"Settle up" only opens the screen. */
const WRITES =
  /^\W*(add|edit|delete|remove|mark|record|claim|post|save|invite|settings|freeze|unfreeze|send|share|new |make|suggest|withdraw|change|answer|fold|take|give|i.ll|i had|i shared|not mine|sort out|reopen|offer|decide|organise|write|no preference|none for me|i.m in|not sure|can.t make|view my answer|upload|scan|itemise|claim yours|set up|remind|tell |i.ve paid|reply for|put .* down|confirm payment)/i

/** Every enabled control on screen that writes: by name for buttons, menu items and links, and every form field. */
async function writeControls(page: Page): Promise<string[]> {
  await page.waitForLoadState('networkidle')
  const found: string[] = []
  const scope = (await page.getByRole('dialog').count()) ? page.getByRole('dialog').last() : page.locator('body')
  for (const role of ['button', 'menuitem', 'link'] as const) {
    for (const el of await scope.getByRole(role, { name: WRITES }).all()) {
      if ((await el.isVisible()) && (await el.isEnabled())) found.push(`${role}: ${(await el.getAttribute('aria-label')) ?? (await el.innerText())}`)
    }
  }
  for (const role of ['radio', 'checkbox', 'textbox', 'switch', 'combobox', 'spinbutton'] as const) {
    for (const el of await scope.getByRole(role).all()) {
      if ((await el.isVisible()) && (await el.isEnabled())) found.push(`${role}: ${(await el.getAttribute('aria-label')) ?? (await el.getAttribute('name')) ?? ''}`)
    }
  }
  return found
}

const archive = (mock: MockBackend) => {
  mock.db.trips.find((t) => t.id === ID.tripPlan)!.archived_at = new Date().toISOString()
}
/** Money lists its days open: wait for them, so their rows are there to check. */
const openDays = async (page: Page) => {
  await expect(page.getByRole('heading', { level: 3, name: /(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d/ }).first()).toBeVisible()
}
const close = async (page: Page) => {
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

test('the check itself sees write controls on a trip that is not archived', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await page.goto(`${T}/money`)
  await openDays(page)
  await expect(page.getByText('Welcome dinner')).toBeVisible()
  expect((await writeControls(page)).length).toBeGreaterThan(0)
})

for (const who of ['organiser', 'participant'] as Who[]) {
  test(`an archived trip has no enabled write control, as ${who}`, async ({ page, mock, problems }) => {
    await signIn(page, mock, who)
    archive(mock)
    mock.override({ match: (target) => target === 'rpc/calendar_links_list', body: [] })
    const banner = page.getByText('This trip is archived.', { exact: false }).first()

    await page.goto(T)
    await expect(banner).toBeVisible()
    await expect(page.getByRole('button', { name: 'Unarchive' })).toHaveCount(who === 'organiser' ? 1 : 0)
    expect(await writeControls(page), 'Today').toEqual([])

    await page.goto(`${T}/plan`)
    await expect(banner).toBeVisible()
    await page.getByRole('button', { name: /Questions/ }).or(page.getByRole('radio', { name: /Questions/ })).or(page.getByRole('tab', { name: /Questions/ })).first().click()
    await expect(page.getByText('Where are we staying?')).toBeVisible()
    for (const b of await page.getByRole('button', { name: /^(See options|See what everyone chose)/ }).all()) await b.click()
    // The lens switch is the one group of radios that only changes the view.
    expect((await writeControls(page)).filter((c) => !/^radio: (Questions|Days|Map)?$/.test(c)), 'Plan questions').toEqual([])

    await page.getByRole('radio', { name: 'Days' }).or(page.getByRole('button', { name: 'Days' })).or(page.getByRole('tab', { name: 'Days' })).first().click()
    await page.getByText('Fly out').first().click()
    await expect(page.getByRole('dialog')).toBeVisible()
    expect(await writeControls(page), 'Plan item').toEqual([])
    await close(page)
    expect((await writeControls(page)).filter((c) => !/^radio: (Questions|Days|Map)?$/.test(c)), 'Plan days').toEqual([])

    await page.goto(`${T}/money`)
    await openDays(page)
    await expect(page.getByText('Welcome dinner')).toBeVisible()
    expect(await writeControls(page), 'Money').toEqual([])
    await page.getByRole('button', { name: 'Settle up', exact: true }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    expect((await writeControls(page)).filter((c) => !c.startsWith('radio')), 'Settle up').toEqual([])
    await close(page)
    await page.getByRole('button', { name: /How this adds up/ }).click()
    await page.getByRole('button', { name: 'By category and day' }).click()
    await expect(page.getByRole('dialog', { name: 'What you paid and owe' })).toBeVisible()
    expect(await writeControls(page), 'My breakdown').toEqual([])
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(1)
    await close(page)

    await page.goto(`/claim/${CLAIM_CODE}`)
    await expect(page.getByText('Yakitori').first()).toBeVisible()
    await expect(banner).toBeVisible()
    expect(await writeControls(page), 'Who had what').toEqual([])

    await page.goto(`${T}/people`)
    await expect(banner).toBeVisible()
    await expect(page.getByText('Gina Going').first()).toBeVisible()
    expect(await writeControls(page), 'People').toEqual([])

    await page.goto(`${T}?open=todo:${ID.todo}`)
    await expect(page.getByRole('dialog').getByText('Bring your passport details')).toBeVisible()
    expect(await writeControls(page), 'To-dos').toEqual([])
    await close(page)

    await openTripMenuItem(page, 'Add to your calendar')
    await expect(page.getByRole('dialog').getByText('a new link can’t be made', { exact: false })).toBeVisible()
    expect(await writeControls(page), 'Calendar').toEqual([])
    await close(page)

    // Links that exist to fill something in say why instead of opening a form.
    for (const open of ['travel-details', 'rsvp', 'answer-all']) {
      await page.goto(`${T}?open=${open}`)
      await expect(banner).toBeVisible()
      await page.waitForLoadState('networkidle')
      await expect(page.getByRole('dialog'), open).toHaveCount(0)
    }

    expect(mock.writes.filter((w) => !/mark_chat_seen|set_my_time_zone|log_client_error|my_dashboard|_status$|_check$|_list$|availability|my_chat|chat_/.test(w.target))).toEqual([])
    expect(problems.pageErrors).toEqual([])
  })
}

test('frozen balances: no new expense and no hand-recorded payment is offered', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await page.goto(`/${ID.tripDone}/money`)
  await expect(page.getByText('Balances are frozen', { exact: false }).first()).toBeVisible()
  const gone = [/record a payment/i, /add expense/i]
  for (const name of gone) await expect(page.getByRole('button', { name }).filter({ visible: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Open Settle up' }).click()
  await expect(page.getByRole('dialog').getByText('Balances are frozen', { exact: false })).toBeVisible()
  for (const name of gone) await expect(page.getByRole('dialog').getByRole('button', { name })).toHaveCount(0)
})

test('an archived trip still takes the confirmation of a payment already marked as paid, and nothing else', async ({ page, mock }) => {
  await signIn(page, mock, 'organiser')
  const trip = mock.db.trips.find((t) => t.id === ID.tripDone)!
  trip.archived_at = new Date().toISOString()
  const listed = mock.db.settlements[0]
  mock.db.settlements = [
    { ...listed, status: 'marked_paid' },
    { ...listed, id: '00000000-0000-4000-8000-000000000501', from_user_id: ID.olive, to_user_id: ID.pat, status: 'suggested' },
  ]
  await page.goto(`/${ID.tripDone}/money`)
  await page.getByRole('button', { name: 'Settle up', exact: true }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('button', { name: 'Confirm received' })).toBeEnabled()
  for (const name of [/^mark paid/i, /record/i, /unfreeze/i, /freeze balances/i, /payment details/i]) await expect(sheet.getByRole('button', { name })).toHaveCount(0)
})

// The controls the third round added sit on the trip under way and behind a person, an expense and search.
for (const who of ['organiser', 'participant'] as Who[]) {
  test(`an archived trip under way offers none of the newer controls either, as ${who}`, async ({ page, mock, problems }) => {
    await duringTrip(page, mock)
    await signIn(page, mock, who)
    archive(mock)

    await page.goto(T)
    await expect(page.getByText('This trip is archived.', { exact: false }).first()).toBeVisible()
    expect(await writeControls(page), 'Today on the trip').toEqual([])

    await page.goto(`${T}/people`)
    await page.getByTestId('person-row').filter({ hasText: 'Gina' }).first().click()
    await expect(page.getByRole('dialog')).toBeVisible()
    expect(await writeControls(page), 'A person').toEqual([])
    await close(page)

    await page.goto(`${T}/money?expense=${ID.expDinner}`)
    await expect(page.getByRole('dialog', { name: 'Expense', exact: true })).toContainText('Welcome dinner')
    expect((await writeControls(page)).filter((c) => !/ask about/i.test(c)), 'An expense').toEqual([])
    expect(problems.pageErrors).toEqual([])
  })
}

test('frozen balances: the trip under way offers no new expense from Today or from Add', async ({ page, mock }) => {
  await duringTrip(page, mock)
  await signIn(page, mock, 'participant')
  Object.assign(mock.db.trips.find((t) => t.id === ID.tripPlan)!, { settlement_snapshot: { transactions: [], balances: [], created_at: mock.clock }, settlement_snapshot_at: mock.clock, settlement_snapshot_by: ID.olive })
  await page.goto(T)
  await expect(page.getByText('Balances are frozen', { exact: false }).first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add expense' }).filter({ visible: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Add', exact: true }).filter({ visible: true }).first().click()
  const add = page.getByRole('dialog', { name: 'Add' })
  await expect(add).toBeVisible()
  await expect(add.getByRole('button', { name: /^Expense/ })).toHaveCount(0)
})
