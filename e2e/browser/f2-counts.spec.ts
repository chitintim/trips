/**
 * 159 M1: one trip, one organiser, the same numbers on every screen. On a trip in planning one person has not replied and one is on the
 * waitlist: the board, the to-dos sheet, Plan, the question sheet and Today count the same people.
 */
import type { Page } from '@playwright/test'
import { expect, ID, signIn, test } from '../support/test'

const text = async (page: Page) => (await page.locator('main').innerText()) + '\n' + (await page.getByRole('dialog').allInnerTexts()).join('\n')

test('the organiser reads one count of each thing everywhere', async ({ page, mock }) => {
  const section = mock.db.planning_sections.find((s) => s.id === ID.qStay)!
  Object.assign(section, { status: 'selecting', vote_deadline: null })
  await signIn(page, mock, 'organiser')

  await page.goto(`/${ID.tripPlan}?tab=organizer`)
  await page.getByText('By item', { exact: true }).first().click()
  const row = async (title: string) => {
    const button = page.getByRole('button', { name: new RegExp(title.replace(/[?]/g, '\\?')) }).filter({ hasText: /\d+ of \d+/ }).first()
    await expect(button).toBeVisible()
    return (await button.innerText()).match(/(\d+) of (\d+) (done|answered)/)!.slice(1, 3).join(' of ')
  }
  const passport = await row('passport')
  const stay = await row('Where are we staying?')

  await page.goto(`/${ID.tripPlan}?sheet=todos`)
  const todo = page.getByRole('dialog').getByRole('button', { name: /passport/i }).first()
  await expect(todo).toBeVisible()
  await expect.poll(async () => await text(page)).toContain(`${passport} done`)

  await page.goto(`/${ID.tripPlan}/plan`)
  await expect(page.getByRole('button', { name: /^Where are we staying\?/ }).first()).toContainText(`${stay} answered`)
  await page.goto(`/${ID.tripPlan}/plan?open=question:${ID.qStay}`)
  await expect(page.getByRole('dialog')).toContainText(`${stay} answered`)

  await page.goto(`/${ID.tripPlan}?tab=organizer`)
  await expect(page.getByRole('tab', { name: 'By person' }).or(page.getByRole('button', { name: 'By person' })).first()).toBeVisible()
  const people = await page.getByRole('button', { name: /\b\d+ things?\b/ }).count()
  await page.goto(`/${ID.tripPlan}`)
  await expect(page.getByRole('button', { name: new RegExp(`Waiting on ${people} (person|people)`) })).toBeVisible()
})
