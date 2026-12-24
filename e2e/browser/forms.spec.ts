/**
 * The sheets people type into: no iOS zoom (16px fields), thumb-sized save buttons, one write per double tap, and a
 * failed save that says so in plain words and can be tried again.
 */
import type { Locator, Page } from '@playwright/test'
import { test, expect, signIn, ID } from '../support/test'
import { openAdd, openAddExpense, openTripMenuItem } from '../support/app'

const T = `/${ID.tripPlan}`

interface Sheet {
  name: string
  /** The mocked write one save makes. */
  target: string
  /** Opens the sheet, fills it in and returns the save button. */
  fill: (page: Page) => Promise<Locator>
}

const dialog = (page: Page) => page.getByRole('dialog').last()

const SHEETS: Sheet[] = [
  {
    name: 'expense',
    target: 'rpc/save_expense',
    fill: async (page) => {
      await page.goto(`${T}/money`)
      await openAddExpense(page)
      await page.getByRole('textbox', { name: 'Amount' }).fill('12,50')
      await page.getByRole('textbox', { name: 'What was it for?' }).fill('Lift passes')
      return dialog(page).locator('button[type="submit"]')
    },
  },
  {
    name: 'to-do',
    target: 'rest/trip_actions',
    fill: async (page) => {
      await page.goto(`${T}?open=todos-all`)
      await dialog(page).getByRole('button', { name: 'New to-do' }).click()
      await dialog(page).getByRole('textbox', { name: /^Title/ }).fill('Pack the boots')
      return dialog(page).locator('button[type="submit"]')
    },
  },
  {
    name: 'question',
    target: 'rpc/save_question',
    fill: async (page) => {
      await page.goto(`${T}/plan`)
      await openAdd(page, 'A question for the group')
      await dialog(page).getByRole('textbox', { name: /^Question/ }).fill('Where do we eat?')
      await dialog(page).getByRole('textbox', { name: /^Options/ }).fill('Pizza\nCurry')
      return dialog(page).getByRole('button', { name: /^(save|add|ask|post|create)/i }).last()
    },
  },
  {
    name: 'booking',
    target: 'rpc/save_booking',
    fill: async (page) => {
      await page.goto(`${T}?tab=console`)
      await dialog(page).getByRole('tab', { name: /Bookings/ }).click()
      await dialog(page).getByRole('button', { name: /add a booking/i }).first().click()
      await dialog(page).getByRole('textbox', { name: /What did you book/ }).fill('Lodge deposit')
      return dialog(page).getByRole('button', { name: /^(save|add|track)/i }).last()
    },
  },
  {
    name: 'record a payment',
    target: 'rpc/record_payment',
    fill: async (page) => {
      await page.goto(`${T}/money`)
      await page.getByRole('button', { name: /Record a payment/ }).click()
      const to = dialog(page).getByRole('combobox', { name: /Who did you pay|Who paid you/ })
      await to.selectOption({ index: 1 })
      await dialog(page).getByLabel(/^Amount/).fill('5')
      return dialog(page).locator('button[type="submit"]')
    },
  },
  {
    name: 'invite link',
    target: 'rpc/create_trip_invitation',
    fill: async (page) => {
      await page.goto(`${T}/people`)
      await page.getByRole('button', { name: /^Invite someone/ }).filter({ visible: true }).first().click()
      return dialog(page).getByRole('button', { name: 'Make an invite link' })
    },
  },
  {
    name: 'to-do from Add',
    target: 'rest/trip_actions',
    fill: async (page) => {
      await page.goto(T)
      await openAdd(page, 'To-do')
      await dialog(page).getByRole('textbox', { name: /^Title/ }).fill('Pack the boots')
      return dialog(page).locator('button[type="submit"]')
    },
  },
  {
    name: 'note from Add',
    target: 'rest/trip_notes',
    fill: async (page) => {
      await page.goto(T)
      await openAdd(page, 'Note')
      await dialog(page).getByRole('textbox', { name: 'Message' }).fill('Bring cash')
      return dialog(page).locator('button[type="submit"]')
    },
  },
]

/** Sheets that are only measured (their saves are not the point here). */
const ALSO_MEASURE: Array<{ name: string; open: (page: Page) => Promise<void> }> = [
  ...(['Something that’s happening', 'An idea'] as const).map((what) => ({
    name: what.toLowerCase(),
    open: async (page: Page) => {
      await page.goto(T)
      await openAdd(page, what)
    },
  })),
  { name: 'travel details', open: (page) => page.goto(`${T}?open=travel-details`).then(() => undefined) },
  {
    name: 'profile',
    open: async (page) => {
      await page.goto(T)
      await openTripMenuItem(page, 'Profile')
    },
  },
  {
    name: 'edit trip',
    open: async (page) => {
      await page.goto(T)
      await openTripMenuItem(page, 'Edit trip')
    },
  },
  {
    name: 'ask',
    open: async (page) => {
      await page.goto(T)
      await page.getByRole('button', { name: 'Ask the assistant', exact: true }).click()
      await expect(dialog(page).locator('textarea')).toBeVisible()
    },
  },
]

/** The background as painted, and the value a token stands for in the same words. */
const background = (button: Locator) => button.evaluate((el) => getComputedStyle(el).backgroundColor)
const token = (page: Page, name: string) =>
  page.evaluate((t) => {
    const probe = document.body.appendChild(document.createElement('i'))
    probe.style.backgroundColor = `var(${t})`
    const value = getComputedStyle(probe).backgroundColor
    probe.remove()
    return value
  }, name)

async function smallFields(scope: Locator) {
  return scope.locator('input:visible, select:visible, textarea:visible').evaluateAll((els) =>
    els
      .filter((el) => !['checkbox', 'radio', 'file', 'range', 'hidden'].includes((el as HTMLInputElement).type))
      .map((el) => ({ field: `${el.tagName.toLowerCase()} ${el.getAttribute('aria-label') ?? (el as HTMLInputElement).labels?.[0]?.textContent ?? el.getAttribute('placeholder') ?? ''}`, px: parseFloat(getComputedStyle(el).fontSize) }))
      .filter((f) => f.px < 16)
  )
}

test.beforeEach(async ({ page, mock }) => {
  await signIn(page, mock)
})

test.describe('on a phone', () => {
  test.skip(({ hasTouch }) => !hasTouch, 'the zoom and thumb rules are about touch screens')

  for (const sheet of SHEETS) {
    test(`${sheet.name}: fields are at least 16px and the save button at least 44px`, async ({ page }) => {
      const save = await sheet.fill(page)
      expect(await smallFields(dialog(page)), 'fields that would make iOS zoom').toEqual([])
      expect(Math.round((await save.boundingBox())!.height), 'save button height').toBeGreaterThanOrEqual(44)
    })
  }

  for (const sheet of ALSO_MEASURE) {
    test(`${sheet.name}: fields are at least 16px`, async ({ page }) => {
      await sheet.open(page)
      await expect(dialog(page)).toBeVisible()
      await page.waitForLoadState('networkidle')
      expect(await smallFields(dialog(page)), 'fields that would make iOS zoom').toEqual([])
    })
  }

  for (const [name, path] of [['login', '/login'], ['sign-up', '/signup'], ['forgot password', '/forgot-password']] as const) {
    test(`${name}: fields are at least 16px`, async ({ page }) => {
      await page.addInitScript(() => window.localStorage.clear())
      await page.goto(path)
      await expect(page.locator('#root input').first()).toBeVisible()
      expect(await smallFields(page.locator('#root'))).toEqual([])
    })
  }
})

for (const sheet of SHEETS) {
  test(`${sheet.name}: a double tap on save sends one write`, async ({ page, mock, hasTouch }) => {
    const save = await sheet.fill(page)
    // Hold the answer so the second tap lands while the first save is still running.
    mock.override({ match: (target, method) => method === 'POST' && target === sheet.target, delay: 700 })
    // A line that loads late (how the payee can be paid) would move the button between measuring it and tapping it.
    await page.waitForLoadState('networkidle')
    // Two real taps 80 ms apart, at the same spot, as a thumb does it (the trial click waits for the sheet to stop moving).
    await save.click({ trial: true })
    const box = (await save.boundingBox())!
    const at = [box.x + box.width / 2, box.y + box.height / 2] as const
    const press = () => (hasTouch ? page.touchscreen.tap(...at) : page.mouse.click(...at))
    await press()
    await page.waitForTimeout(80)
    await press()
    await expect.poll(() => mock.writesTo(sheet.target).length).toBeGreaterThan(0)
    await page.waitForTimeout(1500)
    expect(mock.writesTo(sheet.target)).toHaveLength(1)
  })

  for (const failure of ['server error', 'dropped connection'] as const) {
    test(`${sheet.name}: a save that fails (${failure}) says so plainly and can be tried again`, async ({ page, mock }) => {
      const save = await sheet.fill(page)
      const match = (target: string, method: string) => method === 'POST' && target === sheet.target
      mock.override(
        failure === 'server error'
          ? { match, times: 1, status: 500, body: { code: 'XX000', message: 'relation "public.secret_table" violates SQL constraint fixture_check', details: 'PL/pgSQL function line 12', hint: null } }
          : { match, times: 1, abort: true }
      )
      await save.click()
      await expect.poll(() => mock.writesTo(sheet.target).length).toBe(1)
      await expect(save).toBeEnabled()
      await expect(page.locator('body')).toContainText(/couldn.t|could not|try again|check your connection|went wrong|offline|wasn.t|not saved/i)
      await expect(page.locator('body')).not.toContainText(/failed to fetch|load failed|secret_table|PL\/pgSQL|SQL|TypeError|fixture_check/i)
      // Trying again works, and nothing typed was lost. (The error toast is dismissed first: see the desktop test below.)
      for (const x of await page.getByRole('button', { name: 'Dismiss notification' }).all()) await x.click()
      await save.click()
      await expect.poll(() => mock.writesTo(sheet.target).length).toBe(2)
    })
  }
}

test('the save button says it is incomplete while something is missing, and filled once it is all there', async ({ page }) => {
  await page.goto(`${T}/money`)
  await openAddExpense(page)
  const save = dialog(page).locator('button[type="submit"]')
  await expect(save).toHaveAttribute('data-incomplete', '')
  await expect(save).toBeEnabled()
  await expect.poll(() => background(save)).toBe(await token(page, '--action-soft'))
  await page.getByRole('textbox', { name: 'Amount' }).fill('12,50')
  await expect(save).toHaveAttribute('data-incomplete', '')
  await page.getByRole('textbox', { name: 'What was it for?' }).fill('Lift passes')
  await expect(save).not.toHaveAttribute('data-incomplete')
  // The pointer is elsewhere, so this is the resting colour and not the pressed one.
  await page.mouse.move(0, 0)
  await expect.poll(() => background(save)).toBe(await token(page, '--action'))
})

test('on a desktop, the error toast leaves the booking Save button clickable', async ({ page, mock, hasTouch }) => {
  test.skip(hasTouch, 'on phones toasts sit at the top')
  const booking = SHEETS.find((s) => s.name === 'booking')!
  const save = await booking.fill(page)
  mock.override({ match: (target, method) => method === 'POST' && target === booking.target, times: 1, abort: true })
  await save.click()
  await expect(page.getByRole('button', { name: 'Dismiss notification' })).toBeVisible()
  await save.click({ trial: true, timeout: 2000 })
})
