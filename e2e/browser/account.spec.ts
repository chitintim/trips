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
  await expect(sheet.getByRole('button', { name: 'Delete my account' })).toBeDisabled()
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
    await page.getByRole('dialog', { name: 'Edit profile' }).getByRole('button', { name: new RegExp(`^${row}`) }).click()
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
  await page.getByRole('dialog', { name: 'Edit profile' }).getByRole('button', { name: 'Sign out' }).click()
  const ask = page.getByRole('dialog', { name: 'Sign out?' })
  await ask.getByRole('button', { name: 'Not now' }).click()
  await expect(ask).toHaveCount(0)
  await page.getByRole('dialog', { name: 'Edit profile' }).getByRole('button', { name: 'Sign out' }).click()
  await ask.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/login$/)
})

test('signs out from Profile on the dashboard', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await page.goto('/')
  await page.locator('header').getByRole('button').first().click() // the avatar, which opens Profile
  await page.getByRole('dialog', { name: 'Edit profile' }).getByRole('button', { name: 'Sign out' }).click()
  await page.getByRole('dialog', { name: 'Sign out?' }).getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/login$/)
})
