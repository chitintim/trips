/** The admin frame: every destination in sight on a phone, a way to sign out, rows and figures that read cleanly. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, ID } from '../support/test'
import { address, expectPageFree } from '../support/app'
import type { MockBackend } from '../support/mock'

const PHONE_TABS = ['Health · 1 to check', 'Trips', 'Users', 'Invites', 'Announcements', 'AI usage', 'Assistant']
const HEADINGS: Array<[string, string]> = [
  ['Trips', 'Trips'],
  ['Users', 'Users'],
  ['Invites', 'Invitations'],
  ['Announcements', 'Site announcements'],
  ['AI usage', 'AI usage, last 30 days'],
  ['Assistant', 'Assistant'],
]

function usage(mock: MockBackend) {
  const row = { day: '2026-12-20', function_name: 'parse-receipt', model: 'claude-haiku-5-5', calls: 12, input_tokens: 1234567, output_tokens: 45678, cache_read_tokens: 9876543, cache_write_tokens: 12345 }
  mock.override({
    match: (t) => t === 'rpc/admin_ai_usage_summary',
    body: {
      days: 30,
      usage: [
        { ...row, cost_usd: 1.2345 },
        { ...row, function_name: 'trip-chat', day: '2026-12-19', cost_usd: 0.4567 },
        { ...row, function_name: 'ingest', day: '2026-12-18', cost_usd: 0.0042 },
        { ...row, function_name: 'idle', day: '2026-12-17', cost_usd: 0 },
      ],
      actions: [],
    },
  })
}

/** Where each tab sits, and whether it is really the thing under its own middle (nothing over it, no fade). */
const strip = (page: Page) =>
  page.evaluate(() => {
    const list = document.querySelector<HTMLElement>('[role="tablist"]')!
    const tabs = [...list.querySelectorAll<HTMLElement>('[role="tab"]')].map((tab) => {
      const b = tab.getBoundingClientRect()
      const at = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
      return { name: tab.textContent!.trim(), shown: tab.innerText.replace(/\s+/g, ' ').trim(), left: b.left, right: b.right, top: Math.round(b.top), bottom: b.bottom, width: b.width, height: b.height, onTop: !!at && tab.contains(at) }
    })
    const style = getComputedStyle(list)
    return {
      tabs,
      inner: window.innerWidth,
      tall: window.innerHeight,
      over: list.scrollWidth - list.clientWidth,
      page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      mask: style.maskImage || style.getPropertyValue('-webkit-mask-image'),
    }
  })

for (const [width, lines] of [
  [390, 2],
  [320, 3],
] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`at ${width}px ${scheme}: all seven admin places are on the screen, on at most ${lines} lines`, async ({ page, mock }, info) => {
      await page.setViewportSize({ width, height: 844 })
      await page.emulateMedia({ colorScheme: scheme })
      await signIn(page, mock)
      usage(mock)
      await page.goto('/admin')
      await expect(page.getByRole('tab', { name: 'Assistant', exact: true })).toBeVisible()
      // Whichever is chosen, all of them stay where they are.
      for (const chosen of ['Health', ...HEADINGS.map(([tab]) => tab)]) {
        await page.getByRole('tab', { name: new RegExp(`^${chosen}`) }).click()
        await page.evaluate(() => window.scrollTo(0, 0))
        await expect(async () => {
          const seen = await strip(page)
          if (chosen === 'Health') info.annotations.push({ type: 'boxes', description: JSON.stringify(seen.tabs.map((t) => [t.name, Math.round(t.left), t.top, Math.round(t.width), Math.round(t.height)])) })
          expect(seen.tabs.map((t) => t.shown)).toEqual(PHONE_TABS)
          await expect(page.getByRole('tab', { name: /^Health/ }).locator('svg')).toBeHidden()
          for (const t of seen.tabs) {
            expect(t.left, `${t.name} left`).toBeGreaterThanOrEqual(0)
            expect(t.right, `${t.name} right`).toBeLessThanOrEqual(seen.inner)
            expect(t.top, `${t.name} top`).toBeGreaterThanOrEqual(0)
            expect(t.bottom, `${t.name} bottom`).toBeLessThanOrEqual(seen.tall)
            expect(Math.min(t.width, t.height), `${t.name} size`).toBeGreaterThanOrEqual(43.5)
            expect(t.onTop, `${t.name} is not covered`).toBe(true)
          }
          const rows = new Set(seen.tabs.map((t) => t.top)).size
          expect(rows, 'lines').toBeLessThanOrEqual(lines)
          if (width === 390) expect(rows).toBe(2)
          expect({ strip: seen.over, page: seen.page, mask: seen.mask }).toEqual({ strip: 0, page: 0, mask: 'none' })
        }).toPass({ timeout: 4000 })
        const heading = HEADINGS.find(([tab]) => tab === chosen)?.[1]
        if (heading) await expect(page.getByRole('heading', { name: heading, level: 2, exact: true })).toBeVisible()
        else await expect(page.getByRole('tab', { name: new RegExp(`^${chosen}`) })).toHaveAttribute('aria-selected', 'true')
      }
    })
  }
}

test('arrow keys, Home and End still move along the admin tabs', async ({ page, mock }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, mock)
  await page.goto('/admin')
  const tab = (name: string) => page.getByRole('tab', { name: new RegExp(`^${name}`) })
  await tab('Health').focus()
  for (const [key, name] of [['ArrowRight', 'Trips'], ['ArrowRight', 'Users'], ['ArrowLeft', 'Trips'], ['End', 'Assistant'], ['Home', 'Health'], ['ArrowLeft', 'Assistant']] as const) {
    await page.keyboard.press(key)
    await expect(tab(name)).toBeFocused()
    await expect(tab(name)).toHaveAttribute('aria-selected', 'true')
  }
})

test('on a phone the admin bar scrolls away with the page; from 768px it stays and says Invitations', async ({ page, mock }) => {
  await page.setViewportSize({ width: 390, height: 600 })
  await signIn(page, mock)
  usage(mock)
  await page.goto('/admin')
  await page.getByRole('tab', { name: 'AI usage' }).click()
  await expect(page.getByRole('list', { name: 'AI usage by day' })).toBeVisible()
  await page.evaluate(() => window.scrollTo(0, 500))
  await expect.poll(() => page.getByRole('tablist').evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(0)
  await page.setViewportSize({ width: 1280, height: 400 })
  await expect(page.getByRole('tab', { name: 'Invitations', exact: true })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Invites', exact: true })).toHaveCount(0)
  // Kept on screen only while it is at most a quarter of the window (142, 4.1: stickiness.ts).
  await expect(page.locator('header').first()).not.toHaveCSS('position', 'sticky')
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(page.locator('header').first()).toHaveCSS('position', 'sticky')
})

test('from any admin tab Sign out is two taps away and asks first', async ({ page, mock }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, mock)
  await page.goto('/admin')
  const name = mock.db.users[0].full_name!
  for (const tab of ['Health', 'Trips', 'Users', 'Invites', 'Announcements', 'AI usage', 'Assistant']) {
    await page.getByRole('tab', { name: new RegExp(`^${tab}`) }).click()
    await page.getByRole('button', { name: 'Profile', exact: true }).click()
    const sheet = page.getByRole('dialog', { name })
    await sheet.getByRole('button', { name: 'Sign out' }).click()
    const ask = page.getByRole('dialog', { name: 'Sign out?' })
    await expect(ask).toBeVisible()
    await ask.getByRole('button', { name: 'Not now' }).click()
    await sheet.getByRole('button', { name: 'Close' }).click()
    await expectPageFree(page)
  }
  await page.getByRole('button', { name: 'Profile', exact: true }).click()
  await page.getByRole('dialog', { name }).getByRole('button', { name: 'Profile and settings' }).click()
  await expect(page.getByRole('dialog', { name: 'Profile' }).getByRole('button', { name: 'Download my data' })).toBeVisible()
  await page.getByRole('dialog', { name: 'Profile' }).getByRole('button', { name: 'Close' }).click()
  await expectPageFree(page)
  await page.getByRole('button', { name: 'Profile', exact: true }).click()
  await page.getByRole('dialog', { name }).getByRole('button', { name: 'Sign out' }).click()
  await page.getByRole('dialog', { name: 'Sign out?' }).getByRole('button', { name: 'Sign out' }).click()
  await expect.poll(() => address(page)).toBe('/login')
})

const invitation = (mock: MockBackend) => {
  mock.db.users[1].full_name = 'Alexandria Konstantinopoulou-Featherstonehaugh'
  mock.override({
    match: (t) => t === 'rpc/get_invitation_admin_details',
    body: [
      {
        invitation_id: 'inv-1', code: 'JAPOW-DONE-3', trip_id: ID.tripPlan, expires_at: null, invitation_created_at: '2026-01-01T00:00:00Z', used_at: '2026-01-02T00:00:00Z',
        account_user_id: ID.pat, account_full_name: mock.db.users[1].full_name, account_email: 'alexandria.konstantinopoulou@example.com',
        account_created_at: '2026-01-02T00:00:00Z', account_email_confirmed_at: null, account_last_sign_in_at: null,
      },
    ],
  })
}

for (const width of [390, 320]) {
  test(`an invitation at ${width}px: the account reads down one edge and the three actions share a line`, async ({ page, mock }) => {
    await page.setViewportSize({ width, height: 844 })
    await signIn(page, mock)
    invitation(mock)
    await page.goto('/admin')
    await page.getByRole('tab', { name: /^Inv/ }).click()
    const row = page.getByRole('list', { name: 'Invitations' }).getByRole('listitem')
    const account = row.locator('dd').filter({ hasText: 'Alexandria' })
    const lefts = await account.evaluate((dd) => [...dd.querySelectorAll('p')].map((e) => Math.round(e.getBoundingClientRect().left)))
    const header = await row.locator('dt', { hasText: 'Account' }).evaluate((e) => Math.round(e.getBoundingClientRect().left))
    expect(new Set([...lefts, header]).size, `left edges ${[header, ...lefts]}`).toBe(1)
    const boxes = []
    for (const name of ['Manage', 'Copy link', 'Delete…']) boxes.push((await row.getByRole('button', { name: name === 'Manage' ? /^Manage/ : name, exact: name !== 'Manage' }).boundingBox())!)
    const middles = boxes.map((b) => Math.round(b.y + b.height / 2))
    expect(new Set(middles).size, `middles ${middles} widths ${boxes.map((b) => Math.round(b.width))}`).toBe(1)
    const right = await row.evaluate((li) => li.getBoundingClientRect().right - parseFloat(getComputedStyle(li).paddingRight))
    expect(Math.abs(boxes[2].x + boxes[2].width - right)).toBeLessThanOrEqual(1)
  })
}

test('on a desktop no invitation code wraps and the actions stay on one line', async ({ page, mock }) => {
  await signIn(page, mock)
  invitation(mock)
  await page.goto('/admin')
  await page.getByRole('tab', { name: /^Inv/ }).click()
  for (const width of [1024, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    const table = page.getByRole('table', { name: 'Invitations' })
    const code = table.getByText('JAPOW-DONE-3')
    await expect(code).toBeVisible()
    expect(await code.evaluate((el) => { const r = document.createRange(); r.selectNodeContents(el); return r.getClientRects().length }), `code at ${width}`).toBe(1)
    const middles = await table.getByRole('group', { name: 'Actions' }).getByRole('button').evaluateAll((els) => els.map((e) => { const b = e.getBoundingClientRect(); return Math.round(b.top + b.height / 2) }))
    expect(middles).toHaveLength(3)
    expect(new Set(middles).size, `actions at ${width}: ${middles}`).toBe(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  }
})

test('AI usage: every amount has two decimals, and a sliver is "under $0.01"', async ({ page, mock }) => {
  await signIn(page, mock)
  usage(mock)
  await page.goto('/admin')
  await page.getByRole('tab', { name: 'AI usage' }).click()
  await expect(page.getByRole('heading', { name: 'AI usage, last 30 days' })).toBeVisible()
  const amounts = (await page.locator('main').innerText())!.match(/\$\d+(\.\d+)?/g)!
  expect(amounts.filter((a) => !/^\$\d+\.\d{2}$/.test(a))).toEqual([])
  await expect(page.getByText('under $0.01').filter({ visible: true }).first()).toBeVisible()
  await expect(page.getByText('estimated $1.70.', { exact: false })).toBeVisible()
})

test('on a desktop the Assistant settings and its table share one width, the page’s', async ({ page, mock }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await signIn(page, mock)
  await page.goto('/admin')
  await page.getByRole('tab', { name: 'Assistant' }).click()
  const form = page.getByRole('radiogroup', { name: 'Assistant mode' })
  const table = page.getByRole('table', { name: 'The assistant by trip' })
  await expect(table).toBeVisible()
  const main = (await page.locator('main').boundingBox())!.width
  const widths = [(await form.boundingBox())!.width, (await table.boundingBox())!.width]
  for (const width of widths) expect(width).toBeGreaterThan(main - 100)
  for (const width of [768, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await table.evaluate((t) => t.parentElement!.scrollWidth - t.parentElement!.clientWidth), `table at ${width}`).toBeLessThanOrEqual(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  }
})

test('the admin trips table says places the one way', async ({ page, mock }) => {
  await signIn(page, mock)
  const t = mock.db.trips.find((x) => x.id === ID.tripPlan)!
  t.capacity_limit = 12
  t.confirmation_enabled = true
  await page.goto('/admin')
  await page.getByRole('tab', { name: 'Trips', exact: true }).click()
  await expect(page.getByRole('table', { name: 'Trips' }).or(page.getByRole('list', { name: 'Trips' })).getByText(/^\d+ of 12 places taken$/).filter({ visible: true })).toBeVisible()
})
