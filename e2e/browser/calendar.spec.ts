/** The private calendar link: made from the trip menu, offered to Apple and Google, and switched off again. */
import { test, expect, signIn, ID } from '../support/test'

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
  await page.getByRole('button', { name: 'Trip menu' }).click()
  await page.getByRole('menuitem', { name: /Add to your calendar/ }).click()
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
