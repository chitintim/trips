/** Profile: its rows and sheets, sign out, download my data, and delete my account (mocked backend; no real account is touched). */
import { readFile } from 'node:fs/promises'
import { test, expect, signIn, ID } from '../support/test'
import { openTripMenuItem } from '../support/app'
import type { MockBackend } from '../support/mock'

async function openProfile(page: import('@playwright/test').Page) {
  await page.goto(`/${ID.tripPlan}`)
  await openTripMenuItem(page, 'Profile')
  await expect(page.getByRole('button', { name: 'Download my data' })).toBeVisible()
}

/** Buttons painted in the action or danger colour in the top sheet: a sheet has one filled button at most. */
const filled = (page: import('@playwright/test').Page) =>
  page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement('span'))
    const colours = ['--action', '--danger'].map((token) => {
      probe.style.backgroundColor = `var(${token})`
      return getComputedStyle(probe).backgroundColor
    })
    probe.remove()
    const top = [...document.querySelectorAll('[data-modal-root]')].pop()!
    return [...top.querySelectorAll('button, a')].filter((b) => colours.includes(getComputedStyle(b).backgroundColor)).length
  })

const emptyFiles = (mock: MockBackend) => mock.override({ match: (t) => t.startsWith('storage/v1/object/list/'), body: [] })

test('downloads a file of my own data, with no other person’s email', async ({ page, mock, problems }) => {
  await signIn(page, mock, 'participant')
  emptyFiles(mock)
  mock.override({ match: (t) => t === 'rpc/calendar_links_list', body: [] })
  await openProfile(page)
  await page.getByRole('button', { name: 'Download my data' }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('dialog', { name: 'Download my data' }).getByRole('button', { name: 'Download my data' }).click()
  const file = await download
  expect(file.suggestedFilename()).toMatch(/^trips-my-data-\d{4}-\d{2}-\d{2}\.json$/)
  const text = await readFile((await file.path())!, 'utf8')
  expect(text).toContain('Alpine Planning')
  expect(text).toContain('Airport taxi')
  expect(text).not.toContain('olive@example.test')
  await expect(page.getByRole('button', { name: 'Spreadsheet for Alpine Planning' })).toBeVisible()
  expect(problems.pageErrors).toEqual([])
})

test('says why the account cannot be deleted, then deletes once nothing is in the way', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  // one object, so the answer can change once the block has been dealt with (both Profile and the sheet ask)
  const check = { match: (t: string) => t === 'rpc/account_deletion_check', body: { deleted: false, blockers: [{ kind: 'balance', trip_name: 'Alpine Planning', amount_minor: -1500, currency: 'GBP' }] as object[] } }
  mock.override(check)
  await openProfile(page)
  await page.getByRole('button', { name: 'Delete my account' }).click()
  await expect(page.getByText('You still owe £15.00 on Alpine Planning.', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Close', exact: true }).last().click()

  check.body = { deleted: false, blockers: [] }
  mock.override({ match: (t) => t === 'functions/delete-account', body: { success: true } })
  await page.getByRole('button', { name: 'Delete my account' }).click()
  const sheet = page.getByRole('dialog').last()
  await expect(sheet.getByText('your name becomes “Deleted member”', { exact: false })).toBeVisible()
  const button = sheet.getByRole('button', { name: 'Delete my account' })
  await sheet.getByRole('textbox').fill('delete my')
  await expect(button).toHaveCSS('opacity', '1')
  await button.click()
  await expect(sheet.getByText('Type the words above to confirm.')).toBeVisible()
  await expect(sheet.getByRole('textbox')).toBeFocused()
  await sheet.getByRole('textbox').press('Enter')
  await expect(button).toBeVisible()
  expect(mock.writesTo('functions/delete-account')).toHaveLength(0)
  await sheet.getByRole('textbox').fill('delete my account')
  await sheet.getByRole('button', { name: 'Delete my account' }).click()
  await expect(page).toHaveURL(/\/login$/)
  const calls = mock.writesTo('functions/delete-account')
  expect(calls).toHaveLength(1)
  expect(calls[0].body).toEqual({ action: 'delete_me', confirm: 'delete my account' })
})

test('a deletion that stopped half way is shown in Profile and can be finished', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  mock.override({ match: (t) => t === 'rpc/account_deletion_check', body: { deleted: true, in_progress: true, blockers: [] } })
  mock.override({ match: (t) => t === 'functions/delete-account', body: { success: true } })
  await openProfile(page)
  await expect(page.getByText('Your account deletion did not finish.', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Finish deleting' }).click()
  const sheet = page.getByRole('dialog').last()
  await sheet.getByRole('textbox').fill('delete my account')
  await sheet.getByRole('button', { name: 'Delete my account' }).click()
  await expect(page).toHaveURL(/\/login$/)
  expect(mock.writesTo('functions/delete-account')).toHaveLength(1)
})

test('each row opens its own sheet with one filled button at most, and nothing is wider than the screen', async ({ page, mock, problems }) => {
  await signIn(page, mock, 'participant')
  mock.override({ match: (t) => t === 'rpc/calendar_links_list', body: [] })
  mock.override({ match: (t) => t === 'rpc/account_deletion_check', body: { deleted: false, blockers: [] } })
  await openProfile(page)
  const fits = () => page.evaluate(() => [...document.querySelectorAll('[data-modal-root] .overflow-y-auto')].every((el) => el.scrollWidth <= el.clientWidth))
  expect(await filled(page), 'Profile').toBe(1)
  expect(await fits(), 'Profile').toBe(true)
  for (const [row, title] of [
    ['Email address', 'Email address'],
    ['Emails and reminders', 'Emails and reminders'],
    ['How you', 'How you'],
    ['Calendar link for all your trips', 'Add to your calendar'],
    ['Download my data', 'Download my data'],
    ['Delete my account', 'Delete my account'],
    ['Sign out', 'Sign out?'],
  ]) {
    await page.getByRole('dialog', { name: 'Profile' }).getByRole('button', { name: new RegExp(`^${row}`) }).click()
    const sheet = page.getByRole('dialog', { name: new RegExp(`^${title.replace('?', '\\?')}`) })
    await expect(sheet).toBeVisible()
    await page.waitForLoadState('networkidle')
    expect(await filled(page), title).toBeLessThanOrEqual(1)
    expect(await fits(), title).toBe(true)
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)
  }
  expect(problems.pageErrors).toEqual([])
})

test('signs out from Profile inside a trip, after asking', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await openProfile(page)
  await page.getByRole('dialog', { name: 'Profile' }).getByRole('button', { name: 'Sign out' }).click()
  const ask = page.getByRole('dialog', { name: 'Sign out?' })
  await ask.getByRole('button', { name: 'Not now' }).click()
  await expect(ask).toHaveCount(0)
  await page.getByRole('dialog', { name: 'Profile' }).getByRole('button', { name: 'Sign out' }).click()
  await ask.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/login$/)
})

test('signs out from Profile on the dashboard', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await page.goto('/')
  await page.locator('header').getByRole('button').first().click() // the avatar, which opens Profile
  await page.getByRole('dialog', { name: 'Profile' }).getByRole('button', { name: 'Sign out' }).click()
  await page.getByRole('dialog', { name: 'Sign out?' }).getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/login$/)
})

/** Anything in the admin page that is wider than the screen: the page itself, or something inside a box that scrolls sideways. */
const tooWide = (page: import('@playwright/test').Page) =>
  page.evaluate(() => {
    const out: string[] = []
    if (document.documentElement.scrollWidth > window.innerWidth) out.push(`page ${document.documentElement.scrollWidth}`)
    for (const el of document.querySelectorAll<HTMLElement>('main *')) {
      const box = el.getBoundingClientRect()
      if (!box.width || el.closest('.sr-only')) continue
      if (box.right > window.innerWidth + 0.5) out.push(`${el.tagName} ends at ${Math.round(box.right)}: ${el.textContent?.slice(0, 40)}`)
    }
    return out.slice(0, 5)
  })

const LONG = 'https://example.test/a-very-long-unbroken-address/abcdefghijklmnopqrstuvwxyz0123456789abcdefghijklmnopqrstuvwxyz'

/** Data for the admin tabs that are not the three big lists, each with long words in it. */
function adminData(mock: MockBackend) {
  const usage = { day: '2026-12-20', function_name: 'parse-receipt', model: 'claude-haiku-4-5-20251001', calls: 12, input_tokens: 1234567, output_tokens: 45678, cache_read_tokens: 9876543, cache_write_tokens: 12345, cost_usd: 1.23 }
  mock.override({
    match: (t) => t === 'rpc/admin_ai_usage_summary',
    body: { days: 30, usage: [usage, { ...usage, function_name: 'trip-chat', day: '2026-12-19' }], actions: [{ kind: 'record_payment', proposed: 3, started: 2, done: 1, failed: 1, dismissed: 0, expired: 0, edited: 0 }] },
  })
  mock.override({
    match: (t) => t === 'rpc/admin_health',
    body: { generated_at: new Date().toISOString(), checks: [{ key: 'client_errors', title: 'Errors in browsers', status: 'amber', summary: '1 error today.', todo: 'Look at the list.', details: { by_message: [{ message: LONG, count: 1, versions: ['dev'] }] } }] },
  })
  const at = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()
  mock.db.site_announcements = [{ id: 'a1', title: 'Welcome to the new home of your trips', body_md: LONG, starts_at: at(-1), ends_at: at(9), created_at: at(-1) }]
  mock.db.announcement_dismissals = [{ id: 'd1', announcement_id: 'a1', user_id: ID.olive }]
}

for (const [width, scheme] of [
  [390, 'light'],
  [320, 'dark'],
  [768, 'light'],
  [1280, 'dark'],
] as const) {
  test(`admin tabs at ${width}px: nothing is wider than the page`, async ({ page, mock, problems }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ colorScheme: scheme })
    await signIn(page, mock, 'organiser')
    adminData(mock)
    await page.goto('/')
    const open = (name: string) => page.getByRole('tab', { name: new RegExp(`^${name}`) }).click()
    const phone = width < 768

    await expect(page.getByText(LONG)).toBeVisible()
    expect(await tooWide(page), 'Health').toEqual([])

    await open('Announcements')
    const list = page.getByRole(phone ? 'list' : 'table', { name: 'Site announcements' })
    await expect(list.getByRole('button', { name: 'Edit' })).toBeVisible()
    const [edit, remove] = await Promise.all(['Edit', 'Delete'].map(async (name) => (await list.getByRole('button', { name }).boundingBox())!))
    expect(remove.y >= edit.y + edit.height || remove.x - (edit.x + edit.width) >= 23.5, 'Edit and Delete apart').toBe(true)
    expect(await tooWide(page), 'Announcements').toEqual([])

    await open('AI usage')
    for (const name of ['AI usage by function', 'AI usage by day', 'Assistant actions']) await expect(page.getByRole(phone ? 'list' : 'table', { name })).toBeVisible()
    await expect(page.getByText('claude-haiku-4-5-20251001').filter({ visible: true }).first()).toBeVisible()
    if (!phone) await expect(page.getByRole('table', { name: 'AI usage by day' }).getByRole('cell').nth(1)).toHaveCSS('text-align', 'right')
    expect(await tooWide(page), 'AI usage').toEqual([])

    await open('Assistant')
    const select = page.getByRole('combobox', { name: 'Assistant on Alpine Planning' })
    await expect(select).toBeVisible()
    expect((await page.getByRole('radiogroup', { name: 'Assistant mode' }).boundingBox())!.width).toBeLessThanOrEqual(672)
    expect((await select.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    expect(await tooWide(page), 'Assistant').toEqual([])
    expect(problems.pageErrors).toEqual([])
  })
}

test('a test account is removed only after its email is typed', async ({ page, mock }) => {
  await signIn(page, mock, 'organiser')
  const email = 'quite.a.long.test.account.address@example-domain-name.test'
  for (const u of mock.db.users) Object.assign(u, { is_test: false, deleted_at: null })
  mock.db.users.push({ ...mock.db.users[0], id: '00000000-0000-4000-8000-0000000000aa', full_name: 'Test account with quite a long name', email, role: 'user', is_test: true })
  mock.override({ match: (t) => t === 'functions/delete-account', body: { success: true } })
  await page.goto('/')
  await page.getByRole('tab', { name: /^Users/ }).click()
  await page.getByRole('button', { name: `Remove the test account ${email}` }).click()
  const sheet = page.getByRole('dialog', { name: 'Remove a test account' })
  const button = sheet.getByRole('button', { name: 'Remove account' })
  await sheet.getByRole('textbox').fill('quite')
  await button.click()
  await sheet.getByRole('textbox').press('Enter')
  await expect(sheet.getByText('Type the email address to confirm.')).toBeVisible()
  expect(mock.writesTo('functions/delete-account')).toHaveLength(0)
  await sheet.getByRole('textbox').fill(email)
  await button.click()
  await expect.poll(() => mock.writesTo('functions/delete-account').length).toBe(1)
})

for (const [width, scheme] of [
  [390, 'light'],
  [390, 'dark'],
  [320, 'light'],
  [320, 'dark'],
] as const) {
  test(`delete my account at ${width}px ${scheme}: Cancel beside the red button, and it sends nothing`, async ({ page, mock }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.emulateMedia({ colorScheme: scheme })
    await signIn(page, mock, 'participant')
    mock.override({ match: (t) => t === 'rpc/account_deletion_check', body: { deleted: false, blockers: [] } })
    await openProfile(page)
    await page.getByRole('button', { name: 'Delete my account' }).click()
    const sheet = page.getByRole('dialog', { name: 'Delete my account' })
    await sheet.getByRole('textbox').fill('delete my account')
    const cancel = sheet.getByRole('button', { name: 'Cancel', exact: true })
    const red = sheet.getByRole('button', { name: 'Delete my account' })
    await page.waitForTimeout(500) // the sheet has slid in
    const [a, b] = [(await cancel.boundingBox())!, (await red.boundingBox())!]
    expect(Math.abs(a.y - b.y), 'one line').toBeLessThanOrEqual(1)
    expect(a.x + a.width, 'side by side').toBeLessThan(b.x)
    expect(Math.min(a.height, b.height)).toBeGreaterThanOrEqual(44)
    expect(b.x + b.width).toBeLessThanOrEqual(width)
    await cancel.click()
    await expect(sheet).toHaveCount(0)
    expect(mock.writesTo('functions/delete-account')).toHaveLength(0)
  })

  test(`emails and reminders at ${width}px ${scheme}: Done is in view, and the choice is already saved`, async ({ page, mock }) => {
    await page.setViewportSize({ width, height: 700 })
    await page.emulateMedia({ colorScheme: scheme })
    await signIn(page, mock, 'participant')
    await openProfile(page)
    await page.getByRole('button', { name: /^Emails and reminders/ }).click()
    const sheet = page.getByRole('dialog', { name: 'Emails and reminders' })
    const done = sheet.getByRole('button', { name: 'Done', exact: true })
    await expect(done).toBeInViewport({ ratio: 1 })
    await expect(sheet.getByText('Changes save as you make them.')).toBeInViewport()
    expect((await done.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await sheet.getByRole('checkbox', { name: /^Email notifications/ }).click()
    await expect(sheet.getByText('Saved', { exact: true })).toBeVisible()
    const saved = mock.writesTo('rest/users').length
    expect(saved).toBe(1)
    await done.click()
    await expect(sheet).toHaveCount(0)
    expect(mock.writesTo('rest/users')).toHaveLength(saved)
  })
}

test('the picture hint in Profile reads as one plain sentence', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  Object.assign(mock.db.users.find((u) => u.id === ID.pat)!, { avatar_url: null, avatar_data: { emoji: '🙂', accessory: null, bgColor: '#888888' } })
  await openProfile(page)
  await expect(page.getByText('Add a photo or pick a travel icon.')).toBeVisible()
})

for (const [width, scheme] of [
  [390, 'light'],
  [320, 'dark'],
  [390, 'dark'],
  [320, 'light'],
] as const) {
  test(`assistant settings at ${width}px ${scheme}: Done is in view, and the choice is already saved`, async ({ page, mock }) => {
    await page.setViewportSize({ width, height: 700 })
    await page.emulateMedia({ colorScheme: scheme })
    await signIn(page, mock, 'organiser')
    mock.override({ match: (t) => t === 'rpc/set_trip_chat_settings', body: { chat: false, actions: false, can_manage: true, can_force_on: true, trip: { chat: 'off', actions: 'inherit' }, site: { mode: 'actions', actions_scope: 'all' } } })
    await page.goto(`/${ID.tripPlan}`)
    await openTripMenuItem(page, 'Assistant settings')
    const sheet = page.getByRole('dialog', { name: 'Assistant', exact: true })
    const done = sheet.getByRole('button', { name: 'Done', exact: true })
    await expect(done).toBeInViewport({ ratio: 1 })
    expect((await done.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await sheet.getByRole('tablist', { name: 'Assistant on this trip' }).getByRole('tab', { name: 'Off' }).click()
    await expect.poll(() => mock.writes.filter((w) => w.target.startsWith('rpc/set_trip_chat')).length).toBe(1)
    await done.click()
    await expect(sheet).toHaveCount(0)
    expect(mock.writes.filter((w) => w.target.startsWith('rpc/set_trip_chat'))).toHaveLength(1)
  })
}
