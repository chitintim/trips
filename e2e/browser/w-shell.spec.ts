/** The trip's shell: a header that gives way to large text, search, the menu, links, Add without signal, the skip link and archiving. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, ID } from '../support/test'
import { address, openTripMenuItem, tab } from '../support/app'
import type { MockBackend } from '../support/mock'

const T = `/${ID.tripPlan}`
const LONG = 'Lisbon Long Weekend (the one with all the custard tarts)'

const booking = (over: Record<string, unknown>) => ({
  id: '00000000-0000-4000-8000-000000000901', trip_id: ID.tripPlan, option_id: null, timeline_event_id: null, place_id: null, expense_id: null, booked_by: ID.olive,
  title: 'Ski hire', vendor: 'Powder Depot', confirmation_ref: 'REF-1003', booking_date: '2027-01-25', status: 'reserved', amount: null, currency: 'GBP',
  cancellation_deadline: null, refundable: false, document_url: null, notes: null, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', ...over,
})
function stock(mock: MockBackend) {
  mock.db.bookings = [booking({}), booking({ id: '00000000-0000-4000-8000-000000000902', title: 'Lodge in Hakuba', confirmation_ref: 'REF-2000', timeline_event_id: mock.db.trip_timeline_events[0].id })]
}
const sheet = (page: Page) => page.getByRole('dialog', { name: 'Search this trip' })
const field = (page: Page) => sheet(page).getByRole('searchbox', { name: 'Search this trip' })
const openSearch = async (page: Page) => {
  await openTripMenuItem(page, /^Search this trip/)
  await expect(field(page)).toBeFocused()
}

test('at 320px and twice the text size the name keeps its room and the page its height, on all four tabs', async ({ page, mock, isMobile }) => {
  test.skip(!isMobile, 'phone widths')
  test.setTimeout(90_000)
  await signIn(page, mock)
  await page.setViewportSize({ width: 320, height: 800 })
  for (const name of ['Japow 2027', LONG]) {
    mock.db.trips.find((t) => t.id === ID.tripPlan)!.name = name
    for (const path of ['', '/plan', '/money', '/people']) {
      await page.goto(T + path)
      await page.addStyleTag({ content: 'html{font-size:200% !important}' })
      const h1 = page.getByRole('heading', { level: 1, name })
      await expect(h1).toBeVisible()
      const header = page.locator('[data-trip-header]')
      // It is told how tall it is, or that it does not stick.
      await expect
        .poll(() => header.evaluate((el) => {
          const told = parseFloat(getComputedStyle(el).getPropertyValue('--header-h'))
          const height = el.getBoundingClientRect().height
          return height <= innerHeight * 0.25 ? Math.abs(told - height) < 1 && getComputedStyle(el).position === 'sticky' : told === 0 && getComputedStyle(el).position === 'relative'
        }))
        .toBe(true)
      const room = await h1.evaluate((el) => el.parentElement!.getBoundingClientRect().width / parseFloat(getComputedStyle(el.parentElement!).fontSize))
      expect(room, `${path} title column`).toBeGreaterThanOrEqual(8)
      // Every word of the name is on one line.
      const broken = await h1.evaluate((el) => {
        const node = el.firstChild as Text
        return [...node.data.matchAll(/\S+/g)].filter((m) => {
          const range = document.createRange()
          range.setStart(node, m.index)
          range.setEnd(node, m.index + m[0].length)
          return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1
        }).map((m) => m[0])
      })
      expect(broken, `${path} words`).toEqual([])
      await page.evaluate(() => window.scrollTo(0, 900))
      await page.waitForTimeout(250)
      const free = await page.evaluate(() => {
        let covered = 0
        for (const el of document.querySelectorAll<HTMLElement>('body *')) {
          const s = getComputedStyle(el)
          const r = el.getBoundingClientRect()
          if ((s.position !== 'sticky' && s.position !== 'fixed') || r.width < 100 || r.height < 1) continue
          if (s.position === 'sticky' && Math.abs(r.top - parseFloat(s.top)) > 1.5) continue
          covered += Math.max(0, Math.min(innerHeight, r.bottom) - Math.max(0, r.top))
        }
        return 1 - covered / innerHeight
      })
      expect(free, `${name} ${path} free of sticky parts`).toBeGreaterThanOrEqual(0.7)
      // The words of the bottom bar stay in their own places.
      const over = await page.getByRole('navigation', { name: 'Trip sections' }).filter({ visible: true }).locator('button > span:last-child').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.parentElement!.clientWidth).map((e) => e.textContent))
      expect(over, `${path} bar words`).toEqual([])
    }
  }
})

test('a reference, a word and a place find the booking, and one tap opens it or copies the reference', async ({ page, mock, context, browserName }) => {
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  stock(mock)
  await signIn(page, mock)
  await page.goto(`${T}/money`)
  await openSearch(page)
  for (const query of ['ref-1003', 'HIRE']) {
    await field(page).fill(query)
    await expect(sheet(page).locator('[data-row]').filter({ hasText: 'Ski hire' })).toContainText('Booking · REF-1003 · 25 Jan')
  }
  await expect(sheet(page).locator('[data-match]').first()).toHaveText(/hire/i)
  // No plan item: the reference is copied from the row.
  await sheet(page).getByRole('button', { name: 'Copy reference for Ski hire' }).click()
  await expect(sheet(page).getByText(/^Copied$|^Couldn't copy$/)).toBeVisible()
  await field(page).fill('hakuba')
  await sheet(page).getByRole('button', { name: /Lodge in Hakuba/ }).click()
  await expect(sheet(page)).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp(`${T}/plan`))
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // Nothing typed: what was opened from here, latest first.
  await openSearch(page)
  await expect(sheet(page).getByRole('heading', { name: 'Opened lately' })).toBeVisible()
  await expect(sheet(page).locator('[data-row] .font-medium').first()).toHaveText('Lodge in Hakuba')
  await field(page).fill('xyz')
  await expect(sheet(page).getByText('Nothing on this trip matches "xyz".')).toBeVisible()
})

test('an expense and a person open from search, and search still works with no signal', async ({ page, mock, context }) => {
  await signIn(page, mock)
  await page.goto(`${T}/money`)
  await openSearch(page)
  await field(page).fill('dinner')
  await expect(sheet(page).locator('[data-row]').first()).toBeVisible()
  await page.keyboard.press('Escape')
  await context.setOffline(true)
  await openSearch(page)
  await field(page).fill('dinner')
  await sheet(page).locator('[data-row] button').first().click()
  await expect(sheet(page)).toHaveCount(0)
  // The expense itself, to read.
  const expense = page.getByRole('dialog', { name: 'Expense', exact: true })
  await expect(expense).toContainText('Welcome dinner')
  await context.setOffline(false)
  await expense.getByRole('button', { name: 'Close', exact: true }).first().click()
  await expect(expense).toHaveCount(0)
  await openSearch(page)
  await field(page).fill('olive')
  await sheet(page).getByRole('button', { name: /^Olive.*Person/ }).click()
  await expect(page).toHaveURL(new RegExp(`${T}/people$`))
})

test('many of a kind: five are shown, then all', async ({ page, mock }) => {
  const one = mock.db.expenses.find((e) => e.id === ID.expDinner)!
  mock.db.expenses.push(...Array.from({ length: 40 }, (_, i) => ({ ...one, id: `00000000-0000-4000-8000-0000000007${String(i).padStart(2, '0')}`, description: `Ramen number ${i}`, option_id: null })))
  await signIn(page, mock)
  await page.goto(T)
  await openSearch(page)
  await field(page).fill('ramen')
  await expect(sheet(page).locator('[data-row]')).toHaveCount(5)
  await sheet(page).getByRole('button', { name: 'Show all 40' }).click()
  await expect(sheet(page).locator('[data-row]')).toHaveCount(40)
})

test('Ctrl+K and "/" open search, Escape gives the focus back, and typing is left alone', async ({ page, mock, isMobile }) => {
  test.skip(isMobile, 'a keyboard')
  await signIn(page, mock)
  await page.goto(T)
  const opener = tab(page, 'Money')
  for (const key of ['Control+k', 'Meta+k', '/']) {
    await opener.focus()
    await page.keyboard.press(key)
    await expect(field(page)).toBeFocused()
    // With the sheet open the keys are letters, or nothing.
    await page.keyboard.press('/')
    await expect(field(page)).toHaveValue('/')
    await page.keyboard.press('Escape')
    await expect(sheet(page)).toHaveCount(0)
    await expect(opener).toBeFocused()
  }
  await page.getByRole('button', { name: 'Search this trip' }).filter({ visible: true }).click()
  await expect(field(page)).toBeFocused()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Add', exact: true }).filter({ visible: true }).click()
  await page.keyboard.press('Control+k')
  await expect(sheet(page)).toHaveCount(0)
})

test('the menu is in three groups, and Invite opens its sheet', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(T)
  await page.getByRole('button', { name: 'Trip menu' }).click()
  const menu = page.getByRole('dialog', { name: 'Trip menu' })
  const groups = await menu.locator('[data-row]').first().locator('xpath=../..').locator(':scope > div').evaluateAll((els) => els.map((g) => [...g.querySelectorAll('[data-row] .font-medium')].map((n) => n.textContent)))
  expect(groups[0]).toEqual(['Search this trip', 'Invite someone', 'Add to your calendar', 'Profile'])
  expect(groups[1].slice(0, 3)).toEqual(['Organiser tools', 'Edit trip', 'Replies and places'])
  expect(groups[2]).toEqual(expect.arrayContaining(['Archive trip']))
  await expect(menu.getByText('Plan, bookings, expenses, people, notes')).toBeVisible()
  await menu.getByRole('button', { name: 'Invite someone' }).click()
  await expect(page.getByRole('dialog', { name: 'Add a person' })).toBeVisible()
})

test('somebody who does not run the trip has no Invite and no organiser group', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await page.goto(T)
  await page.getByRole('button', { name: 'Trip menu' }).click()
  const menu = page.getByRole('dialog', { name: 'Trip menu' })
  await expect(menu.getByRole('button', { name: /^Search this trip/ })).toBeVisible()
  await expect(menu.getByRole('button', { name: 'Invite someone' })).toHaveCount(0)
  await expect(menu.getByRole('button', { name: 'Organiser tools' })).toHaveCount(0)
})

test('links to an expense and to the email choices', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}?open=expense:${ID.expDinner}`)
  await expect(page).toHaveURL(new RegExp(`${T}/money`))
  await page.goto(`${T}?open=emails`)
  // Profile, and over it Emails and reminders.
  const emails = page.getByRole('dialog', { name: 'Emails and reminders' })
  await expect(emails).toBeVisible()
  expect(address(page)).toContain('profile=emails')
  await emails.getByRole('button', { name: 'Done' }).click()
  await page.getByRole('dialog', { name: 'Profile' }).getByRole('button', { name: 'Close', exact: true }).first().click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect.poll(() => address(page)).toBe(T)
})

test('without signal Add still opens: an expense can be started, the rest says why not', async ({ page, mock, context }) => {
  await signIn(page, mock)
  await page.goto(T)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.waitForFunction(() => performance.getEntriesByType('resource').some((e) => /ExpenseEditorWizard-[\w-]+\.js$/.test(e.name)))
  await context.setOffline(true)
  const add = page.getByRole('button', { name: 'Add', exact: true }).filter({ visible: true })
  await expect(add).not.toHaveAttribute('aria-disabled', 'true')
  await add.click()
  const list = page.getByRole('dialog', { name: 'Add' })
  const note = list.getByRole('button', { name: /^Note/ })
  await expect(note).toHaveAttribute('aria-disabled', 'true')
  await expect(note).toContainText('Needs signal')
  const expense = list.getByRole('button', { name: /^Expense/ })
  await expect(expense).not.toHaveAttribute('aria-disabled', 'true')
  await note.click({ force: true })
  await expect(list).toBeVisible()
  await expense.click()
  const form = page.getByRole('dialog').last()
  const byHand = form.getByRole('button', { name: /yourself|by hand|manually/i })
  await expect(byHand.or(page.getByRole('textbox', { name: 'Amount' })).first()).toBeVisible()
  if (await byHand.count()) await byHand.first().click()
  await expect(page.getByRole('textbox', { name: 'Amount' })).toBeVisible()
})

test('the skip link comes first and takes the focus past the header', async ({ page, mock, browserName }) => {
  await signIn(page, mock)
  await page.goto(`${T}/plan`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  const link = page.getByRole('link', { name: 'Skip to the content' })
  // Safari leaves links out of Tab unless asked, so there the link is focused directly.
  if (browserName === 'webkit') await link.focus()
  else await page.keyboard.press('Tab')
  await expect(link).toBeFocused()
  expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await page.keyboard.press('Enter')
  await expect(page.locator('main')).toBeFocused()
  expect(await page.locator('main [data-trip-header]').count()).toBe(0)
  expect(address(page)).toBe(`${T}/plan`)
})

test('somebody else archives while the sheet is open: the person is told, and nothing is turned round', async ({ page, mock, context }) => {
  await signIn(page, mock)
  await page.goto(T)
  await openTripMenuItem(page, 'Archive trip')
  const confirm = page.getByRole('dialog', { name: 'Archive this trip?' })
  await expect(confirm.getByText('Everybody can still read the trip. Nothing on it can be added or edited, and it leaves the list.')).toBeVisible()
  mock.db.trips.find((t) => t.id === ID.tripPlan)!.archived_at = new Date().toISOString()
  // Coming back to the page reads the trip again.
  await context.setOffline(true)
  await context.setOffline(false)
  await page.evaluate(() => {
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
  })
  const done = page.getByRole('dialog', { name: 'Already archived' })
  await expect(done.getByText("Somebody did it just before you. There's nothing left to do.")).toBeVisible({ timeout: 15_000 })
  await expect(done.getByRole('button', { name: 'Unarchive' })).toHaveCount(0)
  await expect(done.getByRole('button', { name: 'Archive', exact: true })).toHaveCount(0)
  expect(mock.writesTo('rpc/set_trip_archived')).toHaveLength(0)
})

test('search fits narrow phones in light and dark, every target big enough', async ({ page, mock, isMobile }) => {
  test.skip(!isMobile, 'phone widths')
  stock(mock)
  await signIn(page, mock)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 700 })
      await page.goto(T)
      await openSearch(page)
      await field(page).fill('h')
      await expect(sheet(page).locator('[data-row]').first()).toBeVisible()
      expect(await page.evaluate(() => [...document.querySelectorAll('[data-sheet-panel] *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 0.5).length)).toBe(0)
      for (const target of await sheet(page).locator('button:visible, input:visible').all()) {
        const box = (await target.boundingBox())!
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(43.5)
      }
      await page.keyboard.press('Escape')
    }
  }
})
