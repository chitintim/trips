/** A reload cuts off the requests in flight. That is not a fault of the app, so nothing is written to the error log about it. */
import { test, expect, signIn, ID } from '../support/test'

test('reloading while the trip is being fetched logs no error', async ({ page, mock }) => {
  await signIn(page, mock, 'organiser')
  // Every report the app starts, kept across the reload.
  await page.addInitScript(() => {
    const real = window.fetch.bind(window)
    window.fetch = (input, init) => {
      if (String(input instanceof Request ? input.url : input).includes('log_client_error')) sessionStorage.setItem('e2e-logged', `${sessionStorage.getItem('e2e-logged') ?? ''}${String(init?.body)}\n`)
      return real(input, init)
    }
  })
  await page.goto(`/${ID.tripPlan}/money`)
  await expect(page.getByRole('heading', { name: 'Alpine Planning' })).toBeVisible()
  // Twice over, the second time while the first page is still waiting for its answers.
  mock.override({ match: (target) => target.startsWith('rest/') || target.startsWith('rpc/get'), delay: 1_500 })
  for (const wait of [300, 300]) {
    await page.reload()
    await page.waitForTimeout(wait)
  }
  mock.overrides.length = 0
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Alpine Planning' })).toBeVisible()
  // Longer than the app holds a failed request before it reports it.
  await page.waitForTimeout(1_500)
  expect(await page.evaluate(() => sessionStorage.getItem('e2e-logged'))).toBeNull()
})
