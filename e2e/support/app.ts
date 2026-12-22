/** Small helpers for getting around the app in the browser tests. */
import type { Page } from '@playwright/test'
import { expect } from './test'

/** The Money list groups expenses by day, some of them folded away: open them all. */
export async function openDayGroups(page: Page) {
  const headers = page.getByRole('button', { name: /(expense|payment)s?( ·|$)/ })
  await expect(headers.first()).toBeVisible()
  // Payments and expenses load separately; a group that arrives late would otherwise stay folded.
  await page.waitForLoadState('networkidle')
  await expect(async () => {
    for (const h of await headers.all()) if ((await h.getAttribute('aria-expanded')) === 'false') await h.click()
    await expect(page.getByRole('button', { name: /(expense|payment)s?( ·|$)/, expanded: false })).toHaveCount(0, { timeout: 500 })
  }).toPass()
}

/** The space buttons: the bottom bar on a phone, the sidebar on a desktop (the other one is hidden). */
export function tab(page: Page, name: 'Today' | 'Plan' | 'Money' | 'People') {
  return page.locator('nav, [data-bottom-nav]').getByRole('button', { name, exact: true }).or(page.getByRole('tab', { name, exact: true })).filter({ visible: true }).first()
}

/** The path and query of the current address. */
export const address = (page: Page) => {
  const u = new URL(page.url())
  return u.pathname + u.search + u.hash
}

/** What a closed sheet must leave behind: a page that scrolls and can be tapped. */
export async function expectPageFree(page: Page) {
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect
    .poll(() => page.evaluate(() => ({ overflow: document.body.style.overflow, inert: document.getElementById('root')!.hasAttribute('inert') })))
    .toEqual({ overflow: '', inert: false })
}

/** A sheet's history entry is added just after it appears; wait for it before pressing Back. */
export async function sheetSettled(page: Page) {
  await expect.poll(() => page.evaluate(() => !!(history.state as { __sheet?: string } | null)?.__sheet)).toBe(true)
}

export async function openAddExpense(page: Page) {
  await page.getByRole('button', { name: 'Add expense' }).filter({ visible: true }).first().click()
  const amount = page.getByRole('textbox', { name: 'Amount' })
  const byHand = page.getByRole('button', { name: /Enter it yourself/ })
  // Before package D8 the sheet first asks "scan or enter"; after it, the form opens at once.
  await expect(amount.or(byHand).first()).toBeVisible()
  if (await byHand.isVisible()) await byHand.click()
  await expect(amount).toBeVisible()
}

/** Opens the ••• trip menu and taps an entry, whether the menu is a pop-up menu (menuitem) or a sheet (button). */
export async function openTripMenuItem(page: Page, name: string | RegExp) {
  await page.getByRole('button', { name: 'Trip menu' }).filter({ visible: true }).first().click()
  await tripMenuItem(page, name).click()
}
export const tripMenuItem = (page: Page, name: string | RegExp) =>
  page.getByRole('menuitem', { name }).or(page.getByRole('dialog', { name: 'Trip menu' }).getByRole('button', { name })).first()

export type AddKind = 'Expense' | 'Something that’s happening' | 'A question for the group' | 'An idea' | 'To-do' | 'Note'
/** The bottom bar's Add slot (the sidebar button on a desktop), then one thing to add. Works once package D1 is in. */
export async function openAdd(page: Page, what: AddKind) {
  await page.getByRole('button', { name: 'Add', exact: true }).filter({ visible: true }).first().click()
  await page.getByRole('dialog', { name: 'Add' }).getByRole('button', { name: new RegExp(`^${what}`) }).click()
}
