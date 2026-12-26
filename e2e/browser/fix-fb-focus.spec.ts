/** Review 128 M3: after an action the focus goes to the next thing, never to the page. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, duringTrip, ID, day } from '../support/test'
import { openTripMenuItem } from '../support/app'
import { tabThrough, tabTo } from '../support/keyboard'
import { sessionPage } from './w-today-helpers'
import { D, P } from '../support/fixtures/design/db'

const T = `/${ID.tripPlan}`

/** What has the focus, in words; "BODY" when nothing has. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const a = document.activeElement as HTMLElement | null
    if (!a || a === document.body || a === document.documentElement) return 'BODY'
    return `${a.tagName.toLowerCase()} ${(a.getAttribute('aria-label') ?? a.textContent ?? '').trim().slice(0, 80)}`
  })
const press = async (page: Page, target: ReturnType<Page['getByRole']>) => {
  await target.focus()
  await page.keyboard.press('Enter')
}

async function sinceYesterday(page: Page, mock: Parameters<typeof signIn>[1]) {
  await signIn(page, mock, 'participant')
  await page.goto(T)
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('trips.seen.')).length)).toBeGreaterThan(0)
  await page.waitForLoadState('networkidle')
  const base = mock.db.trip_timeline_events[0]
  for (let i = 0; i < 8; i++) mock.db.trip_timeline_events.push({ ...base, id: `00000000-0000-4000-9000-0000000009${10 + i}`, title: `New thing ${i + 1}`, event_date: day(40), start_time: '10:00:00', place_id: null })
  await page.evaluate(() => {
    const set = Storage.prototype.setItem
    for (const k of Object.keys(localStorage).filter((k) => k.startsWith('trips.seen.'))) set.call(localStorage, k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k)!), at: Date.now() - 2 * 86_400_000 }))
    Storage.prototype.setItem = function (k: string, v: string) {
      if (!k.startsWith('trips.seen.')) set.call(this, k, v)
    }
  })
  await page.goto(T)
}

test('"Show more" moves to the first new row, "Got it" to what comes next', async ({ page, mock }) => {
  await sinceYesterday(page, mock)
  const more = page.getByRole('button', { name: /Show \d+ more/ })
  await expect(more).toBeVisible()
  const rows = page.getByTestId('since-row')
  const before = await rows.count()
  await press(page, more)
  await expect(rows.nth(before).getByRole('button')).toBeFocused()
  await press(page, page.getByRole('button', { name: 'Got it' }))
  await expect(rows).toHaveCount(0)
  await expect.poll(() => focused(page)).not.toBe('BODY')
  expect(await focused(page)).toMatch(/^h[23] /)
})

test('"Show all" in search moves to the first row it added', async ({ page, mock }) => {
  const base = mock.db.expenses.find((e) => e.id === ID.expTaxi)!
  for (let i = 0; i < 40; i++) mock.db.expenses.push({ ...base, id: `00000000-0000-4000-9000-000000005${100 + i}`, description: `Ramen lunch ${i + 1}` })
  await signIn(page, mock)
  await page.goto(T)
  await openTripMenuItem(page, /^Search this trip/)
  const sheet = page.getByRole('dialog', { name: 'Search this trip' })
  await sheet.getByRole('searchbox').fill('Ramen')
  const all = sheet.getByRole('button', { name: /^Show all/ }).first()
  await press(page, all)
  await expect(all).toHaveCount(0)
  await expect(sheet.locator('[data-row]').nth(5).getByRole('button').first()).toBeFocused()
})

test('posting a note returns to "Post a note", and the sheets give the focus back', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(T)
  const post = page.getByRole('button', { name: 'Post a note' })
  await press(page, post)
  await page.getByRole('textbox', { name: 'Message' }).fill('Meet at nine')
  await press(page, page.getByRole('button', { name: 'Post', exact: true }))
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect.poll(() => focused(page)).toBe('button Post a note')
  // "Tell the group" is in a toast: after its sheet the focus is somewhere, not on the page.
  await page.getByRole('button', { name: 'Tell the group' }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect.poll(() => focused(page)).not.toBe('BODY')
})

test('a button that is saving keeps the focus, and a refusal leaves it there', async ({ page, mock }) => {
  await duringTrip(page, mock)
  mock.override({ match: (t) => t === 'rpc/get_trip_essentials', body: [] })
  mock.override({ match: (t) => t === 'rpc/save_trip_essential', status: 400, body: { code: 'P0001', message: 'no' }, delay: 600 })
  await signIn(page, mock)
  await page.goto(T)
  await press(page, page.getByRole('button', { name: 'Add a code or number' }))
  const form = page.getByRole('dialog', { name: 'Add a code or number' })
  await form.getByLabel('Label').fill('Front door')
  await form.getByLabel('Code or number').fill('4471#')
  const save = form.getByRole('button', { name: 'Save' })
  await press(page, save)
  await expect(save).toHaveAttribute('aria-busy', 'true')
  await expect(save).toBeFocused()
  await expect(save).toBeDisabled()
  await expect(page.getByRole('alert').filter({ hasText: "Couldn't save it" })).toBeVisible()
  await expect(save).toBeFocused()
  expect(mock.writesTo('rpc/save_trip_essential')).toHaveLength(1)
})

test('an Undo in a toast over a sheet can be reached with Tab', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(T)
  // drawn a part at a time: a tap during it can land where the button was a moment ago
  await page.waitForLoadState('networkidle')
  await page.getByRole('button', { name: 'Post a note' }).click()
  await page.getByRole('textbox', { name: 'Message' }).fill('Meet at nine')
  await page.getByRole('button', { name: 'Post', exact: true }).click()
  const action = page.getByRole('button', { name: 'Tell the group' })
  await expect(action).toBeVisible()
  await page.getByRole('button', { name: 'Trip menu' }).filter({ visible: true }).first().click()
  await expect(page.getByRole('dialog', { name: 'Trip menu' })).toBeVisible()
  // The sheet opens with its own focus; the message is past at least one of the sheet's controls.
  expect(await tabTo(page, action)).toBeGreaterThan(1)
  // While it has the focus the toast stays, however long.
  await page.waitForTimeout(10_500)
  await expect(action).toBeFocused()
})

test('ticking a to-do on Today and in the list leaves the focus on something', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await page.goto(T)
  const tick = page.locator('main').getByRole('checkbox', { name: /^Mark done/ }).first()
  await tick.focus()
  await page.keyboard.press('Space')
  await expect(page.getByText('To-do done')).toBeVisible()
  await expect.poll(() => focused(page)).not.toBe('BODY')
  await page.getByTestId('all-todos-row').click()
  const sheet = page.getByRole('dialog').last()
  await expect(sheet.getByRole('status', { name: 'Loading' })).toHaveCount(0, { timeout: 12_000 })
  const inSheet = sheet.getByRole('checkbox', { name: /^Mark / }).first()
  await inSheet.focus()
  await page.keyboard.press('Space')
  await page.waitForTimeout(1500)
  expect(await focused(page)).not.toBe('BODY')
})

test('every sheet of this area gives the focus back where it was opened', async ({ page, mock }) => {
  const p0 = await sessionPage(page, mock, P.olivia, 'during')
  mock.override({ match: (t) => t === 'rpc/get_trip_essentials', body: [1, 2, 3].map((i) => ({ id: `c${i}`, kind: 'door', label: `Door ${i}`, value: `44${i}` })) })
  await p0.goto(`/${D.japow}`)
  page = p0
  const openers = [
    page.getByRole('button', { name: /^All bookings/ }),
    page.getByRole('button', { name: /^Codes and numbers/ }),
    page.getByRole('button', { name: 'Post a note' }),
    page.getByRole('button', { name: 'Add', exact: true }).filter({ visible: true }).first(),
    page.getByRole('button', { name: /^Trip menu/ }).filter({ visible: true }).first(),
    page.getByTestId('all-todos-row').getByRole('button'),
  ]
  for (const opener of openers) {
    await opener.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog')).toHaveCount(1)
    await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('[role=dialog]'))).toBe(true)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(opener).toBeFocused()
  }
})

test('Tab does not walk out of Organiser tools > Activity', async ({ page, mock }) => {
  // A full page of the feed, so that "Show more" is there: the sheet's three controls are it, Close and the picked tab.
  for (let i = 0; i < 100; i++)
    mock.db.activity_feed.push({ id: `00000000-0000-4000-9000-000000007${100 + i}`, trip_id: ID.tripPlan, actor: ID.olive, verb: 'vote_cast', entity: null, metadata: null, created_at: new Date(Date.now() - i * 60_000).toISOString() })
  await signIn(page, mock)
  await page.goto(`${T}?tab=console`)
  const sheet = page.getByRole('dialog').last()
  await sheet.getByRole('tab', { name: /Activity/ }).click()
  await expect(sheet.getByRole('button', { name: 'Show more' })).toBeVisible()
  await tabThrough(page, {
    presses: 45,
    atLeast: 3,
    look: async (i) => {
      expect(await page.evaluate(() => (document.activeElement?.closest('[role=dialog]') ? 'in' : `${document.activeElement?.tagName} ${document.activeElement?.outerHTML.slice(0, 200)}`)), `Tab ${i}`).toBe('in')
    },
  })
})
