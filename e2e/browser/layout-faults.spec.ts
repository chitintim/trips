/**
 * Layout faults that only a real browser can see: buttons hidden behind the bottom bar, a sticky control sliding under the header,
 * and a pop-up running off the edge of a phone screen.
 */
import type { Locator } from '@playwright/test'
import { test, expect, signIn, ID, day } from '../support/test'
import { pressTab } from '../support/keyboard'

const T = `/${ID.tripPlan}`

/** The bar's (or sidebar's) Add slot, then one row of its sheet. */
async function openAdd(page: import('@playwright/test').Page, what: string) {
  await page.locator('nav, aside').getByRole('button', { name: 'Add', exact: true }).filter({ visible: true }).click()
  await page.getByRole('dialog', { name: 'Add' }).getByRole('button', { name: new RegExp(`^${what}`) }).click()
}

/** The control is wholly on screen and a tap at its centre reaches it (nothing lies over it). */
async function expectTappable(target: Locator) {
  await expect(target).toBeVisible()
  await expect(async () => {
    const seen = await target.evaluate((el) => {
      const r = el.getBoundingClientRect()
      const vv = window.visualViewport!
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      return {
        inside: r.left >= vv.offsetLeft && r.top >= vv.offsetTop && r.right <= vv.offsetLeft + vv.width + 0.5 && r.bottom <= vv.offsetTop + vv.height + 0.5,
        uncovered: !!hit && el.contains(hit),
      }
    })
    expect(seen).toEqual({ inside: true, uncovered: true })
  }).toPass()
}

const box = async (l: Locator) => (await l.boundingBox())!

test('the note composer opens with Post above the bottom bar', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(T)
  await openAdd(page, 'Note')
  const sheet = page.getByRole('dialog')
  await expectTappable(sheet.getByRole('button', { name: 'Post', exact: true }))
  await expectTappable(sheet.getByRole('button', { name: 'Close', exact: true }))
  await expect(sheet.getByRole('textbox', { name: /Message/ })).toBeFocused()
  await sheet.getByRole('textbox', { name: /Message/ }).fill('Boots are booked')
  await sheet.getByRole('button', { name: 'Post', exact: true }).click()
  await expect(sheet).toHaveCount(0)
})

test('the Plan view control and the day headings stay below the header', async ({ page, mock }) => {
  const base = mock.db.trip_timeline_events[0]
  for (let i = 0; i < 12; i++) mock.db.trip_timeline_events.push({ ...base, id: `00000000-0000-4000-8000-0000000071${String(i).padStart(2, '0')}`, title: `Outing ${i}`, event_date: day(31 + (i % 6)), place_id: null })
  await signIn(page, mock)
  await page.goto(`${T}/plan`)
  await page.getByRole('button', { name: /^Days/ }).or(page.getByRole('tab', { name: /^Days/ })).or(page.getByRole('radio', { name: /^Days/ })).first().click()
  await expect(page.getByText('Outing 0', { exact: true })).toBeVisible()

  const header = page.locator('[data-trip-header]')
  const bar = page.locator('[data-plan-lens-bar]')
  await page.evaluate(() => window.scrollTo(0, 600))
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(300)
  await expect(async () => {
    const h = await box(header)
    const b = await box(bar)
    expect(b.y).toBeGreaterThanOrEqual(h.y + h.height - 0.5)
    const inBar = await bar.evaluate((el, y) => {
      const r = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(r.x + r.width / 2, y))
    }, h.y + h.height + 3)
    expect(inBar).toBe(true)
  }).toPass()

  // A day heading that has stuck sits under the control, not behind it: scroll 10px into a day that has items.
  const heading = page.locator('[data-plan-day-header]', { has: page.locator('xpath=following-sibling::*[contains(., "Outing 0")]') })
  const barBottom = (await box(bar)).y + (await box(bar)).height
  await heading.evaluate((el, limit) => window.scrollBy(0, el.parentElement!.getBoundingClientRect().top - limit + 10), barBottom)
  await expect.poll(async () => Math.round((await box(heading)).y - barBottom)).toBe(0)
})

for (const width of [390, 320]) {
  test(`the "who answered" pop-up stays on a ${width}px screen and closes by Escape or a tap outside`, async ({ page, mock }) => {
    await page.setViewportSize({ width, height: 700 })
    await signIn(page, mock)
    await page.goto(`${T}/plan`)
    await page.getByRole('button', { name: /^Where are we staying\?/ }).click()
    const trigger = page.getByRole('button', { name: /^Who chose / }).first()
    await trigger.scrollIntoViewIfNeeded()
    const size = await box(trigger)
    expect(size.width).toBeGreaterThanOrEqual(43.5)
    expect(size.height).toBeGreaterThanOrEqual(43.5)

    const popup = page.locator('[data-selection-popover]')
    const open = async () => {
      await trigger.click()
      await expect(popup).toBeVisible()
    }
    await open()
    await expect(async () => {
      const p = await box(popup)
      expect(p.x).toBeGreaterThanOrEqual(0)
      expect(p.x + p.width).toBeLessThanOrEqual(width)
      expect(p.y).toBeGreaterThanOrEqual(0)
      expect(p.y + p.height).toBeLessThanOrEqual(700)
    }).toPass()

    await page.keyboard.press('Escape')
    await expect(popup).toHaveCount(0)
    await open()
    await expect(popup.getByRole('button', { name: 'Close' })).toBeFocused()
    // Tab out of the pop-up: it closes and the focus is back where it was opened, not on the page.
    await pressTab(page)
    await expect(popup).toHaveCount(0)
    await expect(trigger).toBeFocused()
    await open()
    await page.mouse.click(2, 2)
    await expect(popup).toHaveCount(0)
  })
}

test('someone who has not replied to a full trip is told so on Today during planning', async ({ page, mock }) => {
  const trip = mock.db.trips.find((t) => t.id === ID.tripPlan)!
  trip.status = 'booking_details'
  trip.capacity_limit = 3
  await signIn(page, mock, 'nora')
  await page.goto(T)
  const card = page.getByTestId('rsvp-standing-card')
  await expect(card).toContainText('Alpine Planning is full')
  await expect(card).toContainText('join the waitlist')
  await expect(page.getByText("You're not going on this trip")).toHaveCount(0)
})
