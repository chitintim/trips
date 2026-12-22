/** Profile: download my data, and delete my account (mocked backend; no real account is touched). */
import { readFile } from 'node:fs/promises'
import { test, expect, signIn, ID } from '../support/test'
import type { MockBackend } from '../support/mock'

async function openProfile(page: import('@playwright/test').Page) {
  await page.goto(`/${ID.tripPlan}`)
  await page.getByRole('button', { name: 'Trip menu' }).filter({ visible: true }).first().click()
  await page.getByRole('button', { name: 'Profile' }).or(page.getByRole('menuitem', { name: 'Profile' })).click()
  await expect(page.getByRole('button', { name: 'Download my data' })).toBeVisible()
}

const emptyFiles = (mock: MockBackend) => mock.override({ match: (t) => t.startsWith('storage/v1/object/list/'), body: [] })

test('downloads a file of my own data, with no other person’s email', async ({ page, mock, problems }) => {
  await signIn(page, mock, 'participant')
  emptyFiles(mock)
  mock.override({ match: (t) => t === 'rpc/calendar_links_list', body: [] })
  await openProfile(page)
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download my data' }).click()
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
