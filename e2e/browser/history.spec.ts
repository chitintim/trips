/* eslint-disable @typescript-eslint/no-explicit-any -- loosely typed test data */
/** The trip screen's history rules: tabs push entries, Back closes the top sheet first, old links land and tidy up. */
import { test, expect, signIn, ID } from '../support/test'
import { address, expectPageFree, sheetSettled, tab, openTripMenuItem } from '../support/app'

const T = `/${ID.tripPlan}`

/** The bar's (or sidebar's) Add slot, then one row of its sheet. */
async function openAdd(page: import('@playwright/test').Page, what: string) {
  await page.locator('nav, aside').getByRole('button', { name: 'Add', exact: true }).filter({ visible: true }).click()
  await page.getByRole('dialog', { name: 'Add' }).getByRole('button', { name: new RegExp(`^${what}`) }).click()
}

async function fromDashboard(page: import('@playwright/test').Page) {
  await page.goto('/')
  // The organiser is an admin, whose dashboard is the console: use the participant view of the trips.
  await page.getByRole('link', { name: /Alpine Planning/ }).or(page.getByRole('button', { name: /Alpine Planning/ })).first().click()
  await expect(page.getByRole('heading', { name: 'Alpine Planning' })).toBeVisible()
}

/** From the keyboard, so the button has focus in every engine (Safari does not focus a button that is only tapped). */
async function openByKeyboard(page: import('@playwright/test').Page, button: import('@playwright/test').Locator) {
  await button.focus()
  await page.keyboard.press('Enter')
}

test('tab taps push history; Back steps through the tabs and then leaves the trip', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await fromDashboard(page)
  for (const [name, path] of [['Plan', `${T}/plan`], ['Money', `${T}/money`], ['People', `${T}/people`]] as const) {
    await tab(page, name).click()
    await expect.poll(() => address(page)).toBe(path)
  }
  for (const path of [`${T}/money`, `${T}/plan`, T, '/']) {
    await page.goBack()
    await expect.poll(() => address(page)).toBe(path)
  }
})

test('the header Back arrow returns to the dashboard from any tab', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await fromDashboard(page)
  await tab(page, 'Money').click()
  await tab(page, 'People').click()
  await expect.poll(() => address(page)).toBe(`${T}/people`)
  await page.getByRole('button', { name: 'Back to your trips' }).filter({ visible: true }).click()
  await expect.poll(() => address(page)).toBe('/')
})

test('an emailed answer-all link opens the questions for somebody who has not replied', async ({ page, mock }) => {
  await signIn(page, mock, 'nora')
  await page.goto(`${T}?open=answer-all`)
  await expect(page.getByRole('dialog')).toContainText('Where are we staying?')
  await expect.poll(() => address(page)).toBe(`${T}/plan?sheet=answer`)
})

test.describe('as the organiser', () => {
  test.beforeEach(async ({ page, mock }) => {
    await signIn(page, mock)
  })

test('tapping the current tab adds no history entry', async ({ page }) => {
    await page.goto(`${T}/money`)
    await expect(page.getByRole('heading', { name: 'Alpine Planning' })).toBeVisible()
    const before = await page.evaluate(() => history.length)
    await tab(page, 'Money').click()
    await tab(page, 'Money').click()
    expect(await page.evaluate(() => history.length)).toBe(before)
  })

  test('Back with a sheet open closes only the sheet, and focus returns to its opener', async ({ page }) => {
    await page.goto(T)
    await tab(page, 'Money').click()
    const opener = page.getByRole('button', { name: /Record a payment/ })
    await openByKeyboard(page, opener)
    await expect(page.getByRole('dialog')).toHaveCount(1)
    await sheetSettled(page)
    await page.goBack()
    await expectPageFree(page)
    expect(address(page)).toBe(`${T}/money`)
    await expect(opener).toBeFocused()
    // No dead Back press is left behind: the next one goes to the previous tab.
    await page.goBack()
    await expect.poll(() => address(page)).toBe(T)
  })

  test('closing a sheet with its X leaves no dead Back press', async ({ page }) => {
    await page.goto(T)
    await tab(page, 'Money').click()
    const opener = page.getByRole('button', { name: /Record a payment/ })
    await openByKeyboard(page, opener)
    await sheetSettled(page)
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
    await expectPageFree(page)
    await expect(opener).toBeFocused()
    await expect.poll(() => page.evaluate(() => !!(history.state as any)?.__sheet)).toBe(false)
    await page.goBack()
    await expect.poll(() => address(page)).toBe(T)
  })

  test('stacked sheets close one at a time with Escape and with Back', async ({ page }) => {
    await page.goto(`${T}/money`)
    await openAdd(page, 'Expense')
    // Before package D8 the sheet first asks "scan or enter".
    const byHand = page.getByRole('button', { name: /Enter it yourself/ })
    await expect(page.getByRole('textbox', { name: 'Amount' }).or(byHand).first()).toBeVisible()
    if (await byHand.isVisible()) await byHand.click()
    await page.getByRole('textbox', { name: 'What was it for?' }).fill('Lift passes')
    const editor = page.getByRole('dialog', { name: 'Add expense' })
    const confirm = page.getByRole('dialog', { name: 'Discard changes?' })

    await page.keyboard.press('Escape')
    await expect(confirm).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(confirm).toHaveCount(0)
    await expect(editor).toBeVisible()
    await expect(page.getByRole('textbox', { name: 'What was it for?' })).toHaveValue('Lift passes')

    // Back on the editor asks first; Back again closes the question only.
    await sheetSettled(page)
    await page.goBack()
    await expect(confirm).toBeVisible()
    await page.waitForTimeout(200) // the editor gets its history entry back 60 ms later
    await page.goBack()
    await expect(confirm).toHaveCount(0)
    await expect(editor).toBeVisible()
    expect(address(page).startsWith(`${T}/money`)).toBe(true)

    await page.waitForTimeout(200)
    await page.goBack()
    await confirm.getByRole('button', { name: 'Discard draft' }).click()
    await expectPageFree(page)
    await expect.poll(() => address(page)).toBe(`${T}/money`)
  })

  test('a refresh stays on the Money tab', async ({ page }) => {
    await page.goto(T)
    await tab(page, 'Money').click()
    await page.reload()
    await expect(page.getByRole('button', { name: /Record a payment/ })).toBeVisible()
    expect(address(page)).toBe(`${T}/money`)
    // Back still works after the reload.
    await page.goBack()
    await expect.poll(() => address(page)).toBe(T)
  })

  const links: Array<[string, string, string, RegExp | null]> = [
    ['?tab=money', `${T}?tab=money`, `${T}/money`, null],
    ['?tab=expenses', `${T}?tab=expenses`, `${T}/money`, null],
    ['?tab=timeline', `${T}?tab=timeline`, `${T}/plan`, null],
    ['?tab=people', `${T}?tab=people`, `${T}/people`, null],
    ['?open=settle', `${T}?open=settle`, `${T}/money`, null],
    ['?open=travel-details', `${T}?open=travel-details`, `${T}/people`, /travel/i],
    ['?open=todos-all', `${T}?open=todos-all`, `${T}?sheet=todos`, /to-dos|shared/i],
    [`?open=todo:id`, `${T}?open=todo:${ID.todo}`, `${T}?sheet=todos`, /to-dos|shared/i],
    [`?open=item:id`, `${T}?open=item:${ID.event}`, `${T}/plan`, /Fly out/],
  ]

  for (const [name, from, to, sheet] of links) {
    test(`${name} lands in the right place with a clean address`, async ({ page }) => {
      await page.goto(from)
      await expect(page.getByRole('heading', { name: 'Alpine Planning', includeHidden: true }).first()).toBeAttached()
      if (sheet) await expect(page.getByRole('dialog').first()).toContainText(sheet)
      await expect.poll(() => address(page).replace(/\?sheet=[^&]*$/, to.includes('?sheet') ? '$&' : '')).toBe(to)
      expect(address(page)).not.toMatch(/[?&](open|tab)=/)
      if (sheet) {
        await sheetSettled(page)
        await page.goBack()
        await expectPageFree(page)
        await expect.poll(() => address(page)).toBe(to.split('?')[0])
      }
    })
  }

  test('an unknown ?open= says so and tidies the address', async ({ page }) => {
    await page.goto(`${T}?open=nonsense`)
    await expect(page.getByText("That link didn't open anything.").first()).toBeVisible()
    await expect.poll(() => address(page)).toBe(T)
  })

  test('an unknown space lands on Today', async ({ page }) => {
    await page.goto(`${T}/nonsense`)
    await expect(page.getByRole('heading', { name: 'Alpine Planning' })).toBeVisible()
    await expect.poll(() => address(page)).toBe(T)
  })

  test('a to-do sheet reopens after a refresh and still closes cleanly', async ({ page }) => {
    await page.goto(`${T}?open=todos-all`)
    await expect(page.getByRole('dialog')).toHaveCount(1)
    await expect.poll(() => address(page)).toBe(`${T}?sheet=todos`)
    await page.reload()
    await expect(page.getByRole('dialog')).toHaveCount(1)
    await sheetSettled(page)
    await page.goBack()
    await expectPageFree(page)
    await expect.poll(() => address(page)).toBe(T)
  })

  test('the organiser console: Escape closes it and frees the page', async ({ page }) => {
    await page.goto(T)
    await openTripMenuItem(page, 'Organise')
    await expect(page.getByRole('dialog', { name: 'Organiser tools' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expectPageFree(page)
    await expect.poll(() => address(page)).toBe(T)
  })
})
