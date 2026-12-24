/**
 * The frame round every trip screen: the whole trip name, nothing hidden behind the bars, one Add slot with one meaning,
 * the to-do count on Today and the trip menu.
 */
import type { Page } from '@playwright/test'
import { test, expect, signIn, ID, type Who } from '../support/test'
import { address, expectPageFree, sheetSettled, tab } from '../support/app'
import type { MockBackend } from '../support/mock'

const T = `/${ID.tripPlan}`
const DONE = `/${ID.tripDone}`
const LONG = 'Lisbon Long Weekend (the one with all the custard tarts)'

const trip = (mock: MockBackend, id: string = ID.tripPlan) => mock.db.trips.find((t) => t.id === id)!
/** The bar's slot (the sidebar's button on a desktop); screens may have their own "Add" buttons. */
const addSlot = (page: Page) => page.locator('nav, aside').getByRole('button', { name: 'Add', exact: true }).filter({ visible: true })
const todayTab = (page: Page) => page.getByRole('button', { name: /^Today(,|$)/ }).filter({ visible: true })

// One test for each colour scheme: both together are 32 page loads, which took all of the 30 seconds on CI's WebKit.
for (const scheme of ['light', 'dark'] as const) test(`the trip name takes up to two lines on Today and one elsewhere, the header the same height, and the menu is headed with all of it, ${scheme}`, async ({ page, mock, isMobile }) => {
  test.skip(!isMobile, 'phone widths')
  await signIn(page, mock)
  await page.emulateMedia({ colorScheme: scheme })
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 700 })
    const heights: number[] = []
    for (const name of ['Japow 2027', LONG]) {
      trip(mock).name = name
      for (const path of ['/plan', '/money', '/people']) {
        await page.goto(`${T}${path}`)
        const one = page.getByRole('heading', { level: 1, name })
        await expect(one).toBeVisible()
        const fit = await one.evaluate((el) => ({ lines: el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight), overflow: getComputedStyle(el).textOverflow, cut: el.scrollWidth > el.clientWidth }))
        expect(fit, `${path} ${width}px`).toEqual({ lines: 1, overflow: 'ellipsis', cut: name === LONG })
      }
      await page.goto(T)
      const h1 = page.getByRole('heading', { level: 1, name })
      await expect(h1).toBeVisible()
      await expect(h1).toHaveAttribute('data-trip-title', '')
      const fit = await h1.evaluate((el) => ({ lines: el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight), cut: el.scrollHeight > el.clientHeight, sideways: el.scrollWidth > el.clientWidth }))
      // Two lines hold all 57 characters at 390px; at 320px the second line may end in "…".
      expect(fit, `Today ${width}px`).toEqual({ lines: name === LONG ? 2 : 1, cut: width === 320 && name === LONG, sideways: false })
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
      const header = page.locator('[data-trip-header]')
      heights.push((await header.boundingBox())!.height)
      // Sticky headings below the header are told how tall it is.
      await expect
        .poll(() => header.evaluate((el) => Math.abs(parseFloat(getComputedStyle(el).getPropertyValue('--header-h')) - el.getBoundingClientRect().height)))
        .toBeLessThan(1)
      for (const button of await header.getByRole('button').all()) {
        const box = (await button.boundingBox())!
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(43.5)
      }
    }
    expect(heights[1], `${width}px ${scheme}`).toBe(heights[0])
    await page.getByRole('button', { name: `Trip menu, ${LONG}` }).click()
    const heading = page.getByRole('dialog', { name: 'Trip menu' }).getByRole('heading', { level: 2 })
    await expect(heading).toContainText(LONG)
    expect(await heading.evaluate((el) => ({ over: el.scrollWidth - el.clientWidth, overflow: getComputedStyle(el).textOverflow }))).toEqual({ over: 0, overflow: 'clip' })
  }
})

test('the dates under the name fit one line at 390px, leave the year out until the trip is over, and are never cut at 320px', async ({ page, mock, isMobile }) => {
  test.skip(!isMobile, 'phone widths')
  mock.clock = '2027-01-08T03:00:00Z'
  await signIn(page, mock)
  const forms = [
    ['2027-01-08', '2027-01-24', '2027-01-31', 'booking_details', '24–31 Jan · 16 days to go'],
    ['2026-08-30', '2026-12-28', '2027-01-04', 'booking_details', '28 Dec – 4 Jan · 120 days to go'],
    ['2027-01-24', '2027-01-24', '2027-01-31', 'booking_details', '24–31 Jan · starts today'],
    ['2027-01-08', '2027-01-24', '2027-01-31', 'trip_ongoing', '24–31 Jan · Happening now'],
  ] as const
  for (const [now, start, end, status, words] of forms) {
    mock.clock = `${now}T03:00:00Z`
    await page.clock.setFixedTime(new Date(mock.clock))
    Object.assign(trip(mock), { start_date: start, end_date: end, status })
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 700 })
      await page.goto(T)
      const header = page.locator('[data-trip-header]')
      await expect(header.getByRole('heading', { level: 1 })).toBeVisible()
      const onToday = (await header.boundingBox())!.height
      for (const path of ['plan', 'money', 'people']) {
        await page.goto(`${T}/${path}`)
        const line = header.locator('p')
        await expect(line).toHaveText(words)
        const fit = await line.evaluate((el) => ({ lines: Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)), over: el.scrollWidth - el.clientWidth, overflow: getComputedStyle(el).textOverflow }))
        expect({ over: fit.over, overflow: fit.overflow }, `${words} ${width}px`).toEqual({ over: 0, overflow: 'clip' })
        if (width === 390) {
          expect(fit.lines, `${path}: ${words}`).toBe(1)
          expect((await header.boundingBox())!.height).toBe(onToday)
        } else expect(fit.lines).toBeLessThanOrEqual(2)
      }
    }
  }
})

test('at the bottom of every tab nothing is behind the bar', async ({ page, mock, isMobile }) => {
  test.skip(!isMobile, 'the bar is for phones')
  await signIn(page, mock)
  for (const path of [T, `${T}/plan`, `${T}/money`, `${T}/people`]) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await page.waitForLoadState('networkidle')
    await expect(async () => {
      const seen = await page.evaluate(() => {
        window.scrollTo(0, document.documentElement.scrollHeight)
        const nav = document.querySelector('nav[aria-label="Trip sections"].fixed')!.getBoundingClientRect()
        const lowest = Math.max(
          ...[...document.querySelector('main')!.querySelectorAll('*')].map((el) => {
            const r = el.getBoundingClientRect()
            return r.width > 1 && r.height > 1 ? r.bottom : 0
          })
        )
        return { lowest, top: nav.top, height: nav.height, fromBottom: window.innerHeight - nav.bottom }
      })
      expect(seen.height).toBe(64)
      expect(seen.fromBottom).toBe(0)
      expect(seen.lowest, path).toBeLessThanOrEqual(seen.top + 0.5)
    }).toPass()
  }
})

const addRows = async (page: Page) => {
  await addSlot(page).click()
  const sheet = page.getByRole('dialog', { name: 'Add' })
  await expect(sheet).toBeVisible()
  return sheet.locator('[data-row] button .font-medium').allTextContents()
}

const ALL = ['Expense', 'Something that’s happening', 'A question for the group', 'An idea', 'To-do', 'Note']
const MEMBER = ['Expense', 'Something that’s happening', 'An idea', 'To-do', 'Note']

const roles: Array<[string, Who, string[]]> = [
  ['an organiser', 'organiser', ALL],
  ['somebody coming', 'participant', MEMBER],
  ['somebody who has not replied', 'nora', MEMBER],
]
for (const [name, who, rows] of roles) {
  test(`Add offers ${name} the same things on every tab`, async ({ page, mock }) => {
    await signIn(page, mock, who)
    await page.goto(T)
    for (const space of ['Today', 'Plan', 'Money', 'People'] as const) {
      if (space !== 'Today') await tab(page, space).click()
      await addSlot(page).click()
      const sheet = page.getByRole('dialog', { name: 'Add' })
      await expect(sheet.locator('[data-row] button .font-medium')).toHaveText(rows)
      await sheetSettled(page)
      await page.goBack()
      await expectPageFree(page)
    }
  })
}

test('a finished trip offers only what can still be recorded', async ({ page, mock }) => {
  await signIn(page, mock)
  trip(mock, ID.tripDone).settlement_snapshot = null
  await page.goto(DONE)
  expect(await addRows(page)).toEqual(['Expense', 'Something that’s happening', 'Note'])
})

test('frozen balances: no expense in Add', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await page.goto(DONE)
  expect(await addRows(page)).toEqual(['Note'])
})

test('an archived trip has no Add and no Ask, and the tabs do not move', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(T)
  await expect(addSlot(page)).toBeVisible()
  const before = await tab(page, 'Money').boundingBox()
  trip(mock).archived_at = new Date().toISOString()
  await page.reload()
  await expect(page.getByText('This trip is archived.')).toBeVisible()
  await expect(addSlot(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Ask the assistant' })).toHaveCount(0)
  expect(await tab(page, 'Money').boundingBox()).toEqual(before)
  await page.getByRole('button', { name: 'Trip menu' }).click()
  const menu = page.getByRole('dialog', { name: 'Trip menu' })
  await expect(menu.getByRole('button', { name: 'Unarchive trip' })).toBeVisible()
  await expect(menu.getByRole('button', { name: 'Edit trip' })).toHaveCount(0)
  await expect(menu.getByRole('button', { name: 'Replies and places' })).toHaveCount(0)
})

test('Back closes the Add sheet and the menu, and focus goes back where it was', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}/plan`)
  for (const [opener, title] of [
    [addSlot(page), 'Add'],
    [page.getByRole('button', { name: 'Trip menu' }), 'Trip menu'],
  ] as const) {
    await opener.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: title })).toBeVisible()
    await sheetSettled(page)
    await page.goBack()
    await expectPageFree(page)
    await expect(opener).toBeFocused()
    expect(address(page)).toBe(`${T}/plan`)
  }
})

test('each row of the Add sheet opens its form, and Back returns to the tab', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}/people`)
  const forms: Array<[string, string | RegExp]> = [
    ['Expense', 'Add expense'],
    ['Something that’s happening', /.+/],
    ['A question for the group', /.+/],
    ['An idea', /.+/],
    ['To-do', /to-do/i],
    ['Note', 'New note'],
  ]
  for (const [row, title] of forms) {
    await addSlot(page).click()
    await page.getByRole('dialog', { name: 'Add' }).getByRole('button', { name: new RegExp(`^${row}`) }).click()
    await expect(page.getByRole('dialog', { name: 'Add', exact: true })).toHaveCount(0)
    await expect(page.getByRole('dialog', { name: title })).toHaveCount(1)
    await sheetSettled(page)
    await page.goBack()
    await expectPageFree(page)
    expect(address(page)).toBe(`${T}/people`)
  }
})

test('Today carries the to-do count and reads it out', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}/money`)
  const today = todayTab(page)
  await expect(today).toHaveAccessibleName(/^Today, \d+ to-dos?(, some past their date)?$/)
  const count = (await today.getAttribute('aria-label'))!.match(/\d+/)![0]
  await expect(today.locator('[data-count]')).toHaveText(count)
  await today.click()
  await expect.poll(() => address(page)).toBe(T)
})

test('the trip menu lists what an organiser and a member each may do', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await page.goto(T)
  await page.getByRole('button', { name: 'Trip menu' }).click()
  const menu = page.getByRole('dialog', { name: 'Trip menu' })
  const rows = () => menu.locator('[data-row] button .font-medium').allTextContents()
  expect(await rows()).toEqual(['Search this trip', 'Add to your calendar', 'Profile', 'Leave trip'])
  await menu.getByRole('button', { name: 'Close' }).click()
  await expectPageFree(page)
})

test('on a desktop the sidebar has the count, Organiser tools and Add, beside one column', async ({ page, mock, isMobile }) => {
  test.skip(!!isMobile, 'desktop only')
  await signIn(page, mock)
  await page.goto(T)
  const side = page.locator('aside')
  await expect(side.getByRole('button', { name: /^Today, \d+/ })).toBeVisible()
  await expect(side.getByRole('button', { name: 'Organiser tools' })).toBeVisible()
  const column = () => page.locator('main > div.relative').evaluate((el) => el.getBoundingClientRect().width - 32)
  expect(await column()).toBeLessThanOrEqual(672)
  await side.getByRole('button', { name: 'Money', exact: true }).click()
  await expect.poll(() => address(page)).toBe(`${T}/money`)
  expect(await column()).toBe(672)
  await side.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Add' })).toBeVisible()
})

test('Plan, Money and People say the trip’s dates under its name; Today does not', async ({ page, mock, isMobile }) => {
  await signIn(page, mock)
  Object.assign(trip(mock), { name: 'Japow 2027' })
  if (isMobile) await page.setViewportSize({ width: 390, height: 844 })
  const header = page.locator('[data-trip-header]')
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    for (const space of ['', '/plan', '/money', '/people']) {
      await page.goto(`${T}${space}`)
      await expect(page.getByRole('heading', { level: 1, name: 'Japow 2027' })).toBeVisible()
      const line = header.locator('p')
      if (!space) await expect(line).toHaveCount(0)
      else {
        await expect(line).toHaveText(/^\d+(–\d+)?( [A-Z][a-z]{2})( – \d+ [A-Z][a-z]{2})? · \d+ days? to go$/)
        const seen = await line.evaluate((el) => ({ size: getComputedStyle(el).fontSize, over: el.scrollWidth - el.clientWidth, cut: getComputedStyle(el).textOverflow }))
        expect(seen).toMatchObject({ size: '14px', cut: 'clip' })
        expect(seen.over).toBeLessThanOrEqual(0)
      }
      // The bar is 56px (and its hairline) with a one-line name, with the dates or without.
      if (isMobile) expect((await header.boundingBox())!.height, `${scheme} ${space}`).toBeCloseTo(57, 0)
    }
  }
  if (!isMobile) return
  await page.setViewportSize({ width: 320, height: 700 })
  await page.goto(`${T}/plan`)
  await expect(header.locator('p')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
})

test('the content starts and ends at the same place on all four tabs', async ({ page, mock, isMobile }) => {
  test.skip(!!isMobile, 'desktop only')
  await signIn(page, mock)
  await page.setViewportSize({ width: 1280, height: 900 })
  const edges: Array<[number, number]> = []
  for (const space of ['', '/plan', '/money', '/people']) {
    await page.goto(`${T}${space}`)
    await page.waitForLoadState('networkidle')
    await expect(page.getByRole('status', { name: 'Loading' })).toHaveCount(0)
    edges.push(
      await page.locator('main > div.relative').evaluate((box) => {
        const rects = [...box.querySelectorAll('*')].filter((el) => !el.closest('.sr-only') && !el.matches('.sticky')) // a stuck bar's ground reaches the screen's edge; what is in it does not.map((el) => el.getBoundingClientRect()).filter((r) => r.width > 1 && r.height > 1)
        return [Math.min(...rects.map((r) => r.left)), Math.max(...rects.map((r) => r.right))] as [number, number]
      })
    )
  }
  for (const e of edges) expect(e).toEqual(edges[0])
})

test('closing a note opened from Add puts focus back on Add', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(T)
  const add = addSlot(page)
  for (const how of ['Close', 'Back'] as const) {
    await add.click()
    await page.getByRole('dialog', { name: 'Add' }).getByRole('button', { name: /^Note/ }).click()
    const note = page.getByRole('dialog', { name: 'New note' })
    await expect(note).toBeVisible()
    await sheetSettled(page)
    if (how === 'Close') await note.getByRole('button', { name: 'Close' }).click()
    else await page.goBack()
    await expectPageFree(page)
    await expect(add, how).toBeFocused()
  }
})
