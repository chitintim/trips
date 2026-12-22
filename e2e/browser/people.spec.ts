import { APP_URL } from '../support/env'
/* eslint-disable @typescript-eslint/no-explicit-any -- loosely typed test data */
/** The people flows, end to end against the mock. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, ID } from '../support/test'

const T = `/${ID.tripPlan}`
const editor = (page: Page) => page.getByRole('dialog').last()

test('invite link: make, copy and switch off', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => void ((window as any).__copied = t) } })
  })
  await page.goto(`${T}/people`)
  await page.getByRole('button', { name: /^Invite someone/ }).click()
  await editor(page).getByRole('button', { name: 'Make an invite link' }).click()
  await editor(page).getByRole('button', { name: 'Copy link' }).click()
  await expect.poll(() => page.evaluate(() => (window as any).__copied)).toContain(`${APP_URL}/join/LINKCODE1`)
  await editor(page).getByRole('button', { name: 'Switch this link off' }).click()
  const confirm = page.getByRole('button', { name: /^(switch (it )?off|yes)/i })
  if (await confirm.count()) await confirm.last().click()
  await expect.poll(() => mock.writesTo('rpc/revoke_invitation').length).toBe(1)
  await expect(editor(page).getByRole('button', { name: 'Make an invite link' })).toBeVisible()
})

test('everybody is in one list, once, with no tabs', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}/people`)
  await expect(page.getByRole('heading', { name: /going$/ })).toBeVisible()
  await expect(page.getByRole('tab')).toHaveCount(0)
  const fold = page.getByRole('button', { name: /^Not going/ })
  if (await fold.count()) await fold.click()
  const managed = page.getByRole('button', { name: /^Manage / })
  await expect(managed).toHaveCount(mock.db.trip_participants.filter((p: any) => p.trip_id === ID.tripPlan && p.active !== false).length)
  const names = await managed.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))
  expect(new Set(names).size).toBe(names.length)
  await page.getByRole('button', { name: /^Who's waiting on whom/ }).click()
  await expect(page.getByRole('dialog', { name: "Who's waiting on whom" })).toBeVisible()
})

test('the organiser offers a free place to the waitlist', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}/people`)
  await page.getByRole('button', { name: /^Offer/ }).first().click()
  await expect.poll(() => mock.writesTo('rpc/offer_waitlist_place').length).toBe(1)
  expect(mock.writesTo('rpc/offer_waitlist_place')[0].body.p_user_id).toBe(ID.wanda)
  await expect(page.getByRole('button', { name: /withdraw/i })).toBeVisible()
})

test('someone who has not replied is asked "Are you coming?" and can answer', async ({ page, mock }) => {
  await signIn(page, mock, 'nora')
  mock.db.trips[0].capacity_limit = 10
  await page.goto(T)
  const card = page.getByTestId('are-you-coming-card')
  await expect(card).toBeVisible()
  await card.getByRole('button').first().click()
  const sheet = editor(page)
  // Saying yes is confirmed with a tick on the review step.
  await sheet.getByRole('checkbox', { name: /I'm in/ }).check()
  await sheet.getByRole('button', { name: "I'm in" }).click()
  await expect.poll(() => mock.writesTo('rest/trip_participants').length).toBe(1)
  expect(mock.writesTo('rest/trip_participants')[0].body).toMatchObject({ confirmation_status: 'confirmed' })
  await expect(card).toHaveCount(0)
})

test('"I\'m in" from Today takes three taps, including the tick', async ({ page, mock }) => {
  await signIn(page, mock, 'nora')
  mock.db.trips[0].capacity_limit = 10
  await page.goto(T)
  await page.getByTestId('are-you-coming-card').getByRole('button', { name: "I'm in" }).click()
  const sheet = editor(page)
  await sheet.getByRole('checkbox', { name: /I'm in/ }).check()
  await sheet.getByRole('button', { name: "I'm in", exact: true }).click()
  await expect.poll(() => mock.writesTo('rest/trip_participants').length).toBe(1)
})
