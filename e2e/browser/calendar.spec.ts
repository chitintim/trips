/** The private calendar link: made from the trip menu, offered to Apple and Google, and switched off again. */
import { test, expect, signIn, ID } from '../support/test'
import { openTripMenuItem } from '../support/app'

const TOKEN = 'ab'.repeat(32)

test('make a calendar link for a trip, then turn it off', async ({ page, mock, problems }) => {
  let links: Array<Record<string, unknown>> = []
  mock.overrides.push(
    { match: (t) => t === 'rpc/calendar_links_list', status: 200, get body() { return links } },
    {
      match: (t) => {
        if (t !== 'rpc/calendar_link_create') return false
        links = [{ id: 'link-1', trip_id: ID.tripPlan, created_at: new Date().toISOString(), last_fetched_at: null }]
        return true
      },
      body: { id: 'link-1', token: TOKEN },
    },
    {
      match: (t) => {
        if (t !== 'rpc/calendar_link_revoke') return false
        links = []
        return true
      },
      body: true,
    }
  )
  await signIn(page, mock, 'participant')
  await page.goto(`/${ID.tripPlan}`)
  await openTripMenuItem(page, /Add to your calendar/)
  const sheet = page.getByRole('dialog', { name: 'Add to your calendar' })
  await sheet.getByRole('button', { name: 'Make my calendar link' }).click()
  await expect(sheet.getByRole('link', { name: 'Add to Apple Calendar' })).toHaveAttribute('href', new RegExp(`^webcal://.+/functions/v1/trip-calendar/${TOKEN}\\.ics$`))
  await expect(sheet.getByRole('link', { name: 'Add to Google Calendar' })).toHaveAttribute('href', /^https:\/\/calendar\.google\.com\/calendar\/r\?cid=webcal/)
  await expect(sheet.getByText('Google Calendar can take up to a day to show changes')).toBeVisible()
  // nothing sticks out of a phone screen
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await sheet.getByRole('button', { name: 'Turn this link off' }).click()
  await sheet.getByRole('button', { name: 'Turn off', exact: true }).click()
  await expect(sheet.getByRole('button', { name: 'Make my calendar link' })).toBeVisible()
  expect(mock.writes.filter((w) => w.target === 'rpc/calendar_link_create')[0].body).toEqual({ p_trip_id: ID.tripPlan })
  expect(problems.csp).toEqual([])
  expect(problems.pageErrors).toEqual([])
})

for (const [width, scheme] of [
  [390, 'light'],
  [320, 'dark'],
] as const) {
  test(`a slow answer at ${width}px: loading rows, then the status and both buttons, without the sheet jumping`, async ({ page, mock, problems }) => {
    // tall enough that the sheet is not at its full height, which would hide a jump
    await page.setViewportSize({ width, height: 1100 })
    await page.emulateMedia({ colorScheme: scheme })
    await signIn(page, mock, 'participant')
    mock.override({
      match: (t) => t === 'rpc/calendar_links_list',
      delay: 3000,
      status: 200,
      body: [{ id: 'link-1', trip_id: ID.tripPlan, created_at: new Date().toISOString(), last_fetched_at: null }],
    })
    await page.goto(`/${ID.tripPlan}`)
    await openTripMenuItem(page, /Add to your calendar/)
    const sheet = page.getByRole('dialog', { name: 'Add to your calendar' })
    await expect(sheet.getByRole('status', { name: 'Loading' }).first()).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Turn this link off' })).toHaveCount(0)
    // where the sheet's title sits: the sheet hangs from the bottom, so a jump in height moves it
    const top = async () => (await sheet.getByRole('heading', { name: 'Add to your calendar' }).boundingBox())!.y
    await page.waitForTimeout(600) // the sheet has slid in
    const before = await top()
    await expect(sheet.getByRole('button', { name: 'Turn this link off' })).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Make a new link' })).toBeVisible()
    await expect(sheet.getByText('A link is on', { exact: false })).toBeVisible()
    await expect(sheet.getByRole('status', { name: 'Loading' })).toHaveCount(0)
    expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(8)
    expect(before, 'the sheet is shorter than the screen').toBeGreaterThan(100)
    expect(problems.pageErrors).toEqual([])
  })
}

for (const width of [390, 320] as const) {
  test(`at ${width}px with no link yet, the sheet does not shrink when the answer arrives`, async ({ page, mock }) => {
    await page.setViewportSize({ width, height: 1100 })
    await signIn(page, mock, 'participant')
    mock.override({ match: (t) => t === 'rpc/calendar_links_list', delay: 3000, status: 200, body: [] })
    await page.goto(`/${ID.tripPlan}`)
    await openTripMenuItem(page, /Add to your calendar/)
    const sheet = page.getByRole('dialog', { name: 'Add to your calendar' })
    await expect(sheet.getByRole('status', { name: 'Loading' }).first()).toBeVisible()
    const top = async () => (await sheet.getByRole('heading', { name: 'Add to your calendar' }).boundingBox())!.y
    await page.waitForTimeout(600) // the sheet has slid in
    const before = await top()
    await expect(sheet.getByRole('button', { name: 'Make my calendar link' })).toBeVisible()
    expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(8)
  })
}

for (const [width, scheme] of [
  [390, 'light'],
  [390, 'dark'],
  [320, 'light'],
  [320, 'dark'],
] as const) {
  test(`at ${width}px ${scheme}, "Turn this link off" stands apart, last in the sheet`, async ({ page, mock }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.emulateMedia({ colorScheme: scheme })
    await signIn(page, mock, 'participant')
    mock.override({ match: (t) => t === 'rpc/calendar_links_list', status: 200, body: [{ id: 'link-1', trip_id: ID.tripPlan, created_at: new Date().toISOString(), last_fetched_at: null }] })
    await page.goto(`/${ID.tripPlan}`)
    await openTripMenuItem(page, /Add to your calendar/)
    const sheet = page.getByRole('dialog', { name: 'Add to your calendar' })
    const make = sheet.getByRole('button', { name: 'Make a new link' })
    const off = sheet.getByRole('button', { name: 'Turn this link off' })
    await expect(off).toBeInViewport({ ratio: 1 })
    await page.waitForTimeout(500) // the sheet has slid in
    const [a, b] = [(await make.boundingBox())!, (await off.boundingBox())!]
    expect(b.y - (a.y + a.height), 'space above the red button').toBeGreaterThanOrEqual(24)
    expect(Math.min(a.height, b.height)).toBeGreaterThanOrEqual(44)
    expect(await sheet.getByRole('button').last().textContent()).toBe('Turn this link off')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })
}
