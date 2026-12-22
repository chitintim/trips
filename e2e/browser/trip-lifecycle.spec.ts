/** Archive, leave and delete a trip, against the mock backend (the rules themselves are tested on the database). */
import type { Page } from '@playwright/test'
import { test, expect, signIn, ID } from '../support/test'
import type { MockBackend } from '../support/mock'

const T = `/${ID.tripPlan}`
const rpc = (mock: MockBackend, name: string, body: unknown) => mock.override({ match: (target) => target === `rpc/${name}`, body })
const menu = async (page: Page, entry: string) => {
  await page.getByRole('button', { name: 'Trip menu' }).click()
  await page.getByRole('menuitem', { name: entry }).click()
}

test('an organiser archives a trip, and an archived trip is read-only', async ({ page, mock, problems }) => {
  await signIn(page, mock, 'organiser')
  rpc(mock, 'set_trip_archived', { archived: true, changed: true })
  await page.goto(`${T}/money`)
  await menu(page, 'Archive trip')
  await expect(page.getByText('No reminder emails are sent.')).toBeVisible()
  await page.getByRole('button', { name: 'Archive', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(mock.writesTo('rpc/set_trip_archived')[0].body).toEqual({ p_trip_id: ID.tripPlan, p_archived: true })

  mock.db.trips.find((t) => t.id === ID.tripPlan)!.archived_at = new Date().toISOString()
  await page.reload()
  await expect(page.getByText('This trip is archived.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Ask the assistant' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Add expense' }).filter({ visible: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Trip menu' }).click()
  await expect(page.getByRole('menuitem', { name: 'Unarchive trip' })).toBeVisible()
  expect(problems.pageErrors).toEqual([])
})

test('leaving says what is in the way, then lets a settled person go', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  rpc(mock, 'trip_leave_check', { can_leave: false, blockers: [{ code: 'balance', net_minor: -1500, currency: 'GBP' }] })
  await page.goto(T)
  await menu(page, 'Leave trip')
  await expect(page.getByRole('dialog').getByText(/You still owe .*Settle up first\./).first()).toBeVisible()
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Leave trip' })).toHaveCount(0)
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).last().click()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  mock.overrides.length = 0
  rpc(mock, 'trip_leave_check', { can_leave: true, blockers: [] })
  rpc(mock, 'leave_trip', { left: true })
  await menu(page, 'Leave trip')
  await page.getByRole('dialog').getByRole('button', { name: 'Leave trip' }).click()
  await expect(page).toHaveURL(/localhost:\d+\/$/)
  expect(mock.writesTo('rpc/leave_trip')).toHaveLength(1)
})

test('deleting needs the trip name typed', async ({ page, mock }) => {
  await signIn(page, mock, 'organiser')
  rpc(mock, 'trip_delete_check', { can_delete: true, reason: null, override_available: false, counts: { people: 4, expenses: 0, payments: 0 } })
  rpc(mock, 'delete_trip', { deleted: true })
  await page.goto(T)
  await menu(page, 'Delete trip')
  const button = page.getByRole('button', { name: 'Delete for ever' })
  await expect(button).toBeDisabled()
  await page.getByRole('textbox', { name: /to confirm/ }).fill('Alpine Planning')
  await button.click()
  await expect(page).toHaveURL(/localhost:\d+\/$/)
  expect(mock.writesTo('rpc/delete_trip')[0].body).toEqual({ p_trip_id: ID.tripPlan, p_confirm_name: 'Alpine Planning', p_test_override: false })
})

test('archived trips sit in their own section of the list', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  mock.db.trips.find((t) => t.id === ID.tripPlan)!.archived_at = new Date().toISOString()
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Alpine Planning' })).toHaveCount(0)
  await page.getByRole('button', { name: /Archived \(1\)/ }).click()
  await expect(page.getByRole('heading', { name: 'Alpine Planning' })).toBeVisible()
})
