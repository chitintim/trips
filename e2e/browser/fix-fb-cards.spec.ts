/** 320px with twice the text size (review 128 M1, S1): no button or link is cut off by its card or the screen, and no sheet scrolls sideways. */
import type { Page } from '@playwright/test'
import { test, expect, sessionPage } from './w-today-helpers'
import { D, P } from '../support/fixtures/design/db'
import { signIn, ID } from '../support/test'
import { openTripMenuItem } from '../support/app'

const J = `/${D.japow}`
const big = (page: Page) =>
  page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style')
    style.textContent = 'html{font-size:200% !important}'
    document.head.appendChild(style)
  }))

/** Buttons and links that reach past the screen or past a box that clips them, or whose own words do not fit them. */
const cut = (page: Page, root: string) =>
  page.locator(root).last().evaluate((el) => {
    const out: string[] = []
    for (const b of el.querySelectorAll<HTMLElement>('button, a[href]')) {
      const r = b.getBoundingClientRect()
      if (!r.width || !r.height || b.closest('.sr-only')) continue
      let left = 0
      let right = document.documentElement.clientWidth
      for (let n = b.parentElement; n; n = n.parentElement) {
        const s = getComputedStyle(n)
        if (s.overflowX === 'visible') continue
        const c = n.getBoundingClientRect()
        left = Math.max(left, c.left)
        right = Math.min(right, c.right)
      }
      if (r.left < left - 0.5 || r.right > right + 0.5 || b.scrollWidth > b.clientWidth + 1) out.push(`${(b.getAttribute('aria-label') ?? b.textContent ?? '').slice(0, 30)} ${Math.round(r.left)}..${Math.round(r.right)} in ${Math.round(left)}..${Math.round(right)}`)
    }
    return out
  })

/** Sheet bodies that scroll sideways. */
const sideways = (page: Page) =>
  page.getByRole('dialog').last().evaluate((d) =>
    [...d.querySelectorAll<HTMLElement>('*')].filter((e) => ['auto', 'scroll'].includes(getComputedStyle(e).overflowY) && e.scrollWidth > e.clientWidth + 1).map((e) => `${e.scrollWidth} > ${e.clientWidth}`)
  )

const open = async (page: Page, mock: Parameters<typeof sessionPage>[1], who: string, stage: 'before' | 'during') => {
  const p = await sessionPage(page, mock, who, stage)
  await p.setViewportSize({ width: 320, height: 568 })
  await big(p)
  mock.override({ match: (t) => t === 'rpc/get_trip_essentials', body: [{ id: 'c1', kind: 'door', label: 'Chalet front door', value: '4471#' }, { id: 'c2', kind: 'wifi', label: 'Wi-Fi', value: 'snowsnowsnow' }] })
  await p.goto(J)
  await expect(p.getByTestId('trip-top')).toBeVisible({ timeout: 20_000 })
  await p.waitForLoadState('networkidle')
  return p
}

for (const [who, id] of [['organiser', P.olivia], ['participant', P.priya]] as const) {
  for (const stage of ['before', 'during'] as const) {
    test(`Today, ${who}, ${stage} the trip: nothing in a card is cut off`, async ({ page, mock, isMobile }) => {
      test.skip(!isMobile, 'phone widths')
      const p = await open(page, mock, id, stage)
      expect(await cut(p, 'main')).toEqual([])
    })
  }
}

test('search results and the sheets of this area: nothing cut off, nothing sideways', async ({ page, mock, isMobile }) => {
  test.skip(!isMobile, 'phone widths')
  test.setTimeout(60_000)
  const p = await open(page, mock, P.olivia, 'during')
  const check = async (name: string) => {
    await p.waitForTimeout(400)
    expect.soft(await cut(p, '[role=dialog]'), `${name}: cut`).toEqual([])
    expect.soft(await sideways(p), `${name}: sideways`).toEqual([])
  }
  const close = async () => {
    await p.keyboard.press('Escape')
    await expect(p.getByRole('dialog')).toHaveCount(0)
  }
  await p.getByRole('button', { name: 'Trip menu' }).filter({ visible: true }).first().click()
  await check('menu')
  await close()
  await openTripMenuItem(p, /^Search this trip/)
  await p.getByRole('searchbox').fill('a')
  await expect(p.locator('[role=dialog] [data-row]').first()).toBeVisible()
  await check('search')
  await close()
  await p.getByRole('button', { name: 'Add', exact: true }).filter({ visible: true }).first().click()
  await check('add')
  await close()
  await p.getByRole('button', { name: /^All bookings/ }).click()
  await check('bookings')
  await close()
  await p.getByRole('button', { name: 'Post a note' }).click()
  await p.getByRole('textbox', { name: 'Message' }).fill('The door code is 4471#')
  await check('note')
  await p.getByRole('button', { name: 'Post', exact: true }).click()
  await p.getByRole('button', { name: 'Tell the group' }).click()
  await check('tell the group')
  await close()
  await p.getByTestId('all-todos-row').click()
  await check('to-dos')
})

test('"Are you coming?": the three answers are whole, and the places are said once', async ({ page, mock, isMobile }) => {
  test.skip(!isMobile, 'phone widths')
  await page.setViewportSize({ width: 320, height: 568 })
  await big(page)
  await signIn(page, mock, 'nora')
  Object.assign(mock.db.trips.find((t) => t.id === ID.tripPlan)!, { confirmation_enabled: true, capacity_limit: 20, confirmation_deadline: null, status: 'confirming_participants' })
  Object.assign(mock.db.trip_participants.find((m) => m.trip_id === ID.tripPlan && m.user_id === ID.nora)!, { confirmation_status: 'pending' })
  const p = page
  await p.goto(`/${ID.tripPlan}`)
  await expect(p.getByTestId('are-you-coming-card')).toBeVisible({ timeout: 20_000 })
  expect(await cut(p, 'main')).toEqual([])
})

/** What a person can see of a sheet's content, between its title and its pinned buttons. */
const room = (page: Page) =>
  page.getByRole('dialog').last().evaluate((d) => {
    const panel = d.querySelector<HTMLElement>('[data-sheet-panel]')!
    const body = d.querySelector<HTMLElement>('textarea, input:not([type=hidden])')!
    let scroller = body.parentElement!
    while (scroller !== panel && !['auto', 'scroll'].includes(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement!
    return scroller.clientHeight / innerHeight
  })

for (const size of [150, 200]) {
  test(`a sheet's pinned buttons at ${size}% text never leave less than a quarter of the screen for what they act on`, async ({ page, mock, isMobile }) => {
    test.skip(!isMobile, 'phone widths')
    const p = await sessionPage(page, mock, P.olivia, 'during')
    await p.setViewportSize({ width: 320, height: 568 })
    await p.addInitScript((pc) => document.addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style')
      style.textContent = `html{font-size:${pc}% !important}`
      document.head.appendChild(style)
    }), size)
    // The most buttons this sheet pins: share, copy, and the daily email.
    await p.addInitScript(() => Object.defineProperty(navigator, 'share', { configurable: true, value: () => Promise.resolve() }))
    mock.override({ match: (t) => t === 'rpc/group_updates_go_out', body: true })
    await p.goto(J)
    // The button is drawn with the first of the page and is carried some 1,800px down as the rest arrives above it: a tap in that moment lands on
    // whatever has taken its place. So the page first.
    await expect(p.getByTestId('trip-top')).toBeVisible({ timeout: 20_000 })
    await p.waitForLoadState('networkidle')
    await p.getByRole('button', { name: 'Post a note' }).click()
    await p.getByRole('textbox', { name: 'Message' }).fill('Meet at nine')
    await expect.poll(() => room(p)).toBeGreaterThanOrEqual(0.25)
    await p.getByRole('button', { name: 'Post', exact: true }).click()
    await p.getByRole('button', { name: 'Tell the group' }).click()
    await expect.poll(() => room(p)).toBeGreaterThanOrEqual(0.25)
    await p.getByRole('dialog').getByRole('button', { name: 'Copy message' }).click()
    await expect(p.getByRole('dialog')).toHaveCount(0)
  })
}
