/** Small faults the last reviews found (report 162 F4, F8, F9; report 169 SHOULD-FIX 2 and 4), on the design capture's trip. */
import type { Page } from '@playwright/test'
import { test, expect } from '../support/test'
import { sessionFor, type MockBackend } from '../support/mock'
import { STORAGE_KEY } from '../support/env'
import { pinDate } from '../support/clock'
import { tabThrough, whatStaysWrong } from '../support/keyboard'
import { D, NOW, P, makeDesignDb } from '../support/fixtures/design/db'

async function japow(page: Page, mock: MockBackend, path: string, clock = NOW) {
  mock.db = makeDesignDb()
  mock.currentUserId = P.olivia
  mock.clock = clock
  await pinDate(page.context(), clock)
  const session = sessionFor(mock.user(P.olivia))
  session.expires_at = Math.floor(Date.parse(clock) / 1000) + 86_400
  await page.addInitScript(
    ([key, value]) => {
      window.localStorage.setItem(key, value)
      window.sessionStorage.setItem('trips-redirect-prompted', '1')
    },
    [STORAGE_KEY, JSON.stringify(session)]
  )
  await page.goto(path)
}
const AFTER = '2027-02-02T09:00:00.000Z'

test('a finished trip does not explain why no reminders go to people who have not replied', async ({ page, mock }) => {
  await japow(page, mock, `/${D.japow}?tab=console`, AFTER)
  await expect(page.getByText('Waiting on', { exact: true }).first()).toBeVisible()
  await expect(page.getByText(/Freeze balances/).first()).toBeVisible()
  await expect(page.getByText(/No reminders for/)).toHaveCount(0)
})

test('a finished trip offers "Mark the trip finished" and says what that adds', async ({ page, mock }) => {
  await japow(page, mock, `/${D.japow}`, AFTER)
  const row = page.getByRole('button', { name: /Mark the trip finished/ })
  await expect(row).toContainText('Adds the Recap to the trip menu')
  await expect(page.getByText(/save the trip as completed|moves to Finished/)).toHaveCount(0)
  await row.click()
  await expect(page.getByRole('dialog', { name: 'Mark the trip finished' })).toContainText('The dates have passed, so it already shows as finished. This adds the Recap to the trip menu.')
})

test('a decided question draws the winning option once', async ({ page, mock }) => {
  await japow(page, mock, `/${D.japow}`)
  const question = mock.db.planning_sections.find((s) => s.id === D.qPass)!
  const winner = mock.db.options.find((o) => o.section_id === D.qPass)!
  question.status = 'completed'
  winner.status = 'booked'
  await page.goto(`/${D.japow}?open=question:${D.qPass}`)
  const sheet = page.getByRole('dialog')
  await expect(sheet).toBeVisible()
  await expect(sheet.getByText(winner.title as string, { exact: true })).toHaveCount(1)
})

test('a row of the kept-on-phone list shows that it opens', async ({ page, mock, context }) => {
  await japow(page, mock, `/${D.japow}/money`)
  await expect(page.getByRole('button', { name: /Add expense/ }).first()).toBeVisible()
  // the form is read once with signal, so that it opens without
  await page.getByRole('button', { name: /Add expense/ }).first().click()
  await expect(page.getByRole('textbox', { name: 'What was it for?' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await context.setOffline(true)
  for (const [what, amount] of [['Ramen', '48'], ['Taxi', '12']] as const) {
    await page.getByRole('button', { name: /Add expense/ }).first().click()
    const form = page.getByRole('dialog')
    await page.getByRole('textbox', { name: 'Amount' }).fill(amount)
    await page.getByRole('textbox', { name: 'What was it for?' }).fill(what)
    await form.getByRole('button', { name: /Keep on this phone/ }).click()
    await expect(form).toHaveCount(0)
  }
  await page.getByRole('button', { name: /2 expenses on this phone/ }).click()
  const list = page.getByRole('dialog', { name: 'Not added yet' })
  const row = list.getByRole('button', { name: /^Ramen/ })
  await expect(row).toContainText('Check and add')
  await row.click()
  await expect(page.getByRole('dialog').getByRole('textbox', { name: 'What was it for?' })).toHaveValue('Ramen')
  await context.setOffline(false)
})

/** Says what has the focus in the page, and names it when any part of it is under the trip header. */
const underHeader = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null
    if (!el || !el.closest('main')) return null
    const top = el.getBoundingClientRect().top
    const header = [...document.querySelectorAll<HTMLElement>('header')].find((h) => getComputedStyle(h).position === 'sticky')
    const bottom = header?.getBoundingClientRect().bottom ?? 0
    return { name: (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 40), under: top < bottom - 1 ? `top ${Math.round(top)}, header ends ${Math.round(bottom)}` : null }
  })

/** Walks back up the page from its last control with the keyboard, and says what was reached and what was under the trip header. */
async function walkBack(page: Page) {
  await page.mouse.wheel(0, 8000).catch(() => page.evaluate(() => window.scrollTo(0, document.body.scrollHeight)))
  await page.waitForTimeout(300)
  await page.locator('main button:visible, main a:visible').last().focus()
  const reached: string[] = []
  const covered: string[] = []
  await tabThrough(page, {
    presses: 45,
    atLeast: 6,
    back: true,
    within: 'main',
    look: async () => {
      const under = await whatStaysWrong(page, async () => {
        const at = await underHeader(page)
        return at?.under ? `${at.name}: ${at.under}` : null
      })
      if (under) covered.push(under)
      const at = await underHeader(page)
      if (at) reached.push(at.name)
    },
  })
  return { reached, covered }
}

for (const [screen, path, wanted] of [
  ['Money', 'money', 'Find an expense'],
  ['Today', '', null],
  ['People', 'people', null],
  ['Plan', 'plan', null],
] as const) {
  test(`going back with the keyboard never leaves the focused control under the trip header: ${screen}`, async ({ page, mock }) => {
    await page.setViewportSize({ width: 390, height: 700 })
    await japow(page, mock, `/${D.japow}/${path}`)
    await expect(page.locator('main button:visible').first()).toBeVisible()
    await page.waitForLoadState('networkidle')
    const { reached, covered } = await walkBack(page)
    if (wanted) expect(reached).toContain(wanted)
    expect(covered).toEqual([])
  })
}
