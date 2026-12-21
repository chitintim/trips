import { test, expect } from '@playwright/test'

/**
 * The trip address model (/:tripId/:space) for a signed-out visitor: a deep link to a space of a trip sends them to
 * the login page (the route is protected) without a crash, and an unknown first segment does too.
 */
test.describe('trip addresses while signed out', () => {
  for (const path of ['/trips/not-a-trip/money', '/trips/not-a-trip/plan', '/trips/not-a-trip/nonsense']) {
    test(`${path} goes to the login page`, async ({ page }) => {
      const errors: string[] = []
      page.on('pageerror', (err) => errors.push(err.message))
      await page.goto(path)
      await expect(page).toHaveURL(/\/trips\/login$/)
      expect(errors).toEqual([])
    })
  }
})
