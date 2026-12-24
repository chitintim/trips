/** Controls that replace themselves or go once used do not leave focus on the page (review 128, M3, on the organiser's own screens). */
import type { Page } from '@playwright/test'
import { test, expect, signIn, ID } from '../support/test'

const T = `/${ID.tripPlan}`
const onPage = (page: Page) => page.evaluate(() => !document.activeElement || document.activeElement === document.body)

test('making and switching off an invite link by keyboard', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}/people`)
  await page.getByRole('button', { name: /^Invite someone/ }).first().click()
  const sheet = page.getByRole('dialog').last()
  await sheet.getByRole('button', { name: 'Make an invite link' }).focus()
  await page.keyboard.press('Enter')
  await expect(sheet.getByTestId('invite-link-url')).toBeVisible()
  await expect.poll(() => onPage(page)).toBe(false)
  await sheet.getByRole('button', { name: 'Switch this link off' }).focus()
  await page.keyboard.press('Enter')
  await expect(sheet.getByRole('button', { name: 'Make an invite link' })).toBeVisible()
  await expect.poll(() => onPage(page)).toBe(false)
})
