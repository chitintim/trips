/** 159 S4: "Save my answer" follows the release's button rule: filled and naming what is missing, or grey with one reason. */
import { expect, signIn, test } from '../support/test'
import { ID } from '../support/fixtures'

test('"Save my answer" says what is missing and goes there; once saved and unchanged it says why it is grey', async ({ page, mock }) => {
  const own = mock.db.planning_sections.find((s) => (s.metadata as { decision_shape?: string } | null)?.decision_shape === 'personal')!
  const ids = new Set(mock.db.options.filter((o) => o.section_id === own.id).map((o) => o.id))
  mock.db.selections = mock.db.selections.filter((s) => !ids.has(s.option_id))
  await signIn(page, mock)
  await page.goto(`/${ID.tripPlan}/plan?open=question:${own.id}`)
  const sheet = page.getByRole('dialog')
  const save = sheet.getByRole('button', { name: 'Save my answer' })
  await expect(save).toBeEnabled()
  await expect(save).not.toHaveAttribute('aria-disabled', 'true')
  await save.click()
  await expect(sheet.getByRole('alert')).toContainText('Tick what you want first.')
  const first = sheet.getByRole('checkbox').first()
  await expect(first).toBeFocused()
  await first.check()
  await save.click()
  await expect(save).toHaveAttribute('aria-disabled', 'true')
  await expect(sheet.getByText('Saved. Change something to save again.')).toBeVisible()
})

// 159 N1: the saving buttons on a person and on Bookings are greyed with no signal, as every other one is.
test('with no signal "Make organiser", "Remove from trip" and "Add a booking" say they need it', async ({ page, mock }) => {
  await signIn(page, mock, 'organiser')
  await page.goto(`/${ID.tripPlan}/people`)
  await page.getByRole('button', { name: /^Pat\b/ }).first().click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('button', { name: 'Make organiser' })).toBeVisible()
  await page.context().setOffline(true)
  for (const name of ['Make organiser', 'Remove from trip']) {
    await expect(sheet.getByRole('button', { name })).toHaveAttribute('aria-disabled', 'true')
  }
  await page.context().setOffline(false)
  await page.goto(`/${ID.tripPlan}?tab=organizer`)
  await page.getByRole('tab', { name: 'Bookings' }).or(page.getByRole('button', { name: 'Bookings', exact: true })).first().click()
  const add = page.getByRole('button', { name: 'Add a booking' }).first()
  await expect(add).toBeVisible()
  await page.context().setOffline(true)
  await expect(add).toHaveAttribute('aria-disabled', 'true')
})
