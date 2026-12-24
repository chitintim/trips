/* eslint-disable @typescript-eslint/no-explicit-any -- loosely typed test data */
/** The person sheet and the organiser's actions: what is offered, one filled button, and where focus goes (reviews 131 and 128). */
import type { Page } from '@playwright/test'
import { test, expect, signIn, ID, day } from '../support/test'
import type { MockBackend } from '../support/mock'

const T = `/${ID.tripPlan}`
const sheet = (page: Page) => page.getByRole('dialog').last()
const row = (page: Page, name: string) => page.getByTestId('person-row').filter({ hasText: name })
const trip = (mock: MockBackend) => mock.db.trips.find((t: any) => t.id === ID.tripPlan) as any
const member = (mock: MockBackend, id: string) => mock.db.trip_participants.find((p: any) => p.trip_id === ID.tripPlan && p.user_id === id) as any
const open = async (page: Page, name: string) => {
  await page.goto(`${T}/people`)
  await expect(row(page, 'Olive')).toBeVisible()
  // "Not going" is closed to begin with
  if (!(await row(page, name).isVisible())) await page.getByRole('button', { name: /not going/i }).click()
  await row(page, name).click()
  await expect(sheet(page).getByText('Travel', { exact: true })).toBeVisible()
}
const writable = (mock: MockBackend) => mock.db.trip_participants.forEach((p: any) => (p.reply_set_by ??= null))
/** Never the page itself: the thing that was used, or what took its place. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const a = document.activeElement as HTMLElement | null
    return !a || a === document.body || a === document.documentElement ? 'body' : (a.getAttribute('aria-label') || a.innerText || a.tagName).trim().split('\n')[0]
  })
/** Buttons painted with the action colour in the top sheet. */
const filled = (page: Page) =>
  sheet(page).evaluate((root) => {
    const probe = document.createElement('div')
    probe.style.background = 'var(--action)'
    document.body.appendChild(probe)
    const action = getComputedStyle(probe).backgroundColor
    probe.remove()
    return [...root.querySelectorAll('button, a')].filter((b) => getComputedStyle(b).backgroundColor === action).map((b) => (b as HTMLElement).innerText)
  })

test('somebody waiting for a place who also has to-dos: one filled button', async ({ page, mock }) => {
  mock.unplaced.add(ID.gina)
  member(mock, ID.gina).confirmation_status = 'confirmed'
  writable(mock)
  await signIn(page, mock)
  await open(page, 'Gina')
  await expect(sheet(page).getByRole('button', { name: 'Give them a place' })).toBeVisible()
  await expect(sheet(page).getByRole('button', { name: 'Send a reminder' })).toBeVisible()
  expect(await filled(page)).toEqual(['Give them a place'])
})

for (const [name, over] of [
  ['marked finished', { status: 'trip_completed', start_date: day(-9), end_date: day(-2) }],
  ['past its last day', { start_date: day(-9), end_date: day(-2) }],
] as const) {
  test(`a trip ${name} does not offer to write a reply down, and says why`, async ({ page, mock }) => {
    Object.assign(trip(mock), over)
    writable(mock)
    await signIn(page, mock)
    await open(page, 'Nora')
    await expect(sheet(page).getByText('This trip is over, so a reply can’t be written down for anybody now.')).toBeVisible()
    await expect(sheet(page).getByRole('button', { name: 'Write down their reply' })).toHaveCount(0)
  })
}

test('on the last day it is still offered', async ({ page, mock }) => {
  Object.assign(trip(mock), { start_date: day(-3), end_date: day(0) })
  writable(mock)
  await signIn(page, mock)
  await open(page, 'Nora')
  await expect(sheet(page).getByRole('button', { name: 'Write down their reply' })).toBeVisible()
})

test('give them a place by keyboard: said once, and focus stays in the sheet', async ({ page, mock }) => {
  mock.unplaced.add(ID.gina)
  member(mock, ID.gina).confirmation_status = 'confirmed'
  writable(mock)
  mock.override({ match: (t) => t === 'rpc/grant_trip_place', body: true, delay: 300 })
  await signIn(page, mock)
  await open(page, 'Gina')
  await sheet(page).getByRole('button', { name: 'Give them a place' }).focus()
  await page.keyboard.press('Enter')
  mock.unplaced.delete(ID.gina)
  await expect(sheet(page).getByText('Gina has their place.')).toBeVisible()
  await expect(page.getByText(/has their place/)).toHaveCount(1)
  await expect.poll(() => focused(page)).not.toBe('body')
})

test('give them a place, refused: focus comes back to the button', async ({ page, mock }) => {
  mock.unplaced.add(ID.gina)
  member(mock, ID.gina).confirmation_status = 'confirmed'
  writable(mock)
  mock.override({ match: (t) => t === 'rpc/grant_trip_place', status: 500, body: { message: 'boom' }, delay: 300 })
  await signIn(page, mock)
  await open(page, 'Gina')
  await sheet(page).getByRole('button', { name: 'Give them a place' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByText("Couldn't give them their place")).toBeVisible()
  await expect.poll(() => focused(page)).toBe('Give them a place')
})

async function replyFor(page: Page, choice: string) {
  await open(page, 'Nora')
  await sheet(page).getByRole('button', { name: 'Write down their reply' }).focus()
  await page.keyboard.press('Enter')
  await expect(sheet(page).getByRole('radiogroup', { name: 'Their reply' })).toBeVisible()
  // the choice comes first: not the optional note
  await expect.poll(() => focused(page)).not.toMatch(/TEXTAREA|Note/)
  await sheet(page).getByRole('radio', { name: choice, exact: true }).click()
  await sheet(page).getByRole('button', { name: 'Save reply' }).focus()
  await page.keyboard.press('Enter')
}

test('writing a reply down: focus goes back to where it was opened from', async ({ page, mock }) => {
  writable(mock)
  mock.override({ match: (t) => t === 'rpc/set_reply_for', body: 'interested', delay: 300 })
  await signIn(page, mock)
  await replyFor(page, 'Not sure')
  await expect(page.getByRole('dialog')).toHaveCount(1)
  await expect.poll(() => focused(page)).toBe('Write down their reply')
})

test('a refused reply: the reason once, and focus on the choices', async ({ page, mock }) => {
  writable(mock)
  mock.override({ match: (t) => t === 'rpc/set_reply_for', status: 400, body: { code: 'P0001', hint: 'they_said_no', message: 'They said they are not going themselves. Ask them to change it.' }, delay: 300 })
  await signIn(page, mock)
  await replyFor(page, 'Going')
  await expect(sheet(page).getByRole('alert')).toContainText('They said they are not going')
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('#reply-for'))).toBe(true)
})

test('a failed save keeps focus on the button', async ({ page, mock }) => {
  writable(mock)
  mock.override({ match: (t) => t === 'rpc/set_reply_for', status: 500, body: { message: 'boom' }, delay: 300 })
  await signIn(page, mock)
  await replyFor(page, 'Going')
  await expect(page.getByText("Couldn't save their reply")).toBeVisible()
  await expect.poll(() => focused(page)).toBe('Save reply')
})

test('a reply the person gave while the sheet was open is not overwritten without being shown', async ({ page, mock }) => {
  writable(mock)
  await signIn(page, mock)
  await open(page, 'Nora')
  await sheet(page).getByRole('button', { name: 'Write down their reply' }).click()
  await sheet(page).getByRole('radio', { name: 'Going', exact: true }).click()
  Object.assign(member(mock, ID.nora), { confirmation_status: 'interested', confirmation_note: 'still checking' })
  await sheet(page).getByRole('button', { name: 'Save reply' }).click()
  await expect(sheet(page).getByText(/reply changed while you had this open. It now says Not sure. They answered for themselves, so only they can change it/)).toBeVisible()
  expect(mock.writesTo('rpc/set_reply_for')).toHaveLength(0)
})

test('the reminder, removal and role steps never drop focus', async ({ page, mock }) => {
  writable(mock)
  await signIn(page, mock)
  await open(page, 'Gina')
  const s = sheet(page)
  await s.getByRole('button', { name: 'Send a reminder' }).focus()
  await page.keyboard.press('Enter')
  const reminder = page.getByRole('dialog', { name: /^Remind/ })
  await reminder.getByRole('button', { name: /^(Copy|Share)/ }).first().focus()
  await page.keyboard.press('Enter')
  await expect(reminder).toHaveCount(0)
  await expect.poll(() => focused(page)).not.toBe('body')
  // Somebody with nothing owing, who can be removed.
  await open(page, 'Wanda')

  await s.getByRole('button', { name: 'Remove from trip' }).focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => focused(page)).toBe('Keep them')
  await page.keyboard.press('Enter')
  await expect.poll(() => focused(page)).toBe('Remove from trip')

  mock.override({ match: (t, m) => t === 'rpc/set_participant_role' && m === 'POST', body: null, status: 200, delay: 300 })
  await s.getByRole('button', { name: 'Make organiser' }).focus()
  await page.keyboard.press('Enter')
  member(mock, ID.wanda).role = 'organizer'
  await expect(s.getByRole('button', { name: 'Step down as organiser' })).toBeVisible()
  await expect.poll(() => focused(page)).toBe('Step down as organiser')
})

test('removing somebody: focus lands on the people list, not on the page', async ({ page, mock }) => {
  writable(mock)
  await signIn(page, mock)
  await open(page, 'Wanda')
  await sheet(page).getByRole('button', { name: 'Remove from trip' }).click()
  await sheet(page).getByRole('button', { name: /^Yes, remove/ }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect.poll(() => focused(page)).not.toBe('body')
})

test('the reply steps move focus on with them', async ({ page, mock }) => {
  member(mock, ID.pat).confirmation_status = 'pending'
  await signIn(page, mock, 'participant')
  await page.goto(`${T}/people`)
  await page.getByTestId('people-reply').getByRole('button').nth(1).focus()
  await page.keyboard.press('Enter')
  await expect(sheet(page)).toBeVisible()
  await expect.poll(() => focused(page)).not.toBe('body')
  await sheet(page).getByRole('button', { name: 'Back' }).focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => focused(page)).not.toBe('body')
  await sheet(page).getByRole('button', { name: /can.t say yet|not sure/i }).first().focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => focused(page)).not.toBe('body')
  await sheet(page).getByRole('button', { name: 'Save' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect.poll(() => focused(page)).not.toBe('body')
})

for (const status of ['confirmed', 'declined', 'interested', 'conditional', 'cancelled']) {
  test(`somebody who answered for themselves (${status}) is not offered to the organiser, and it says why`, async ({ page, mock }) => {
    writable(mock)
    member(mock, ID.nora).confirmation_status = status
    await signIn(page, mock)
    await open(page, 'Nora')
    await expect(sheet(page).getByText('Nora has answered for themselves, so only they can change it.')).toBeVisible()
    await expect(sheet(page).getByRole('button', { name: 'Write down their reply' })).toHaveCount(0)
  })
}

test('an answer an organiser wrote down can still be changed', async ({ page, mock }) => {
  writable(mock)
  Object.assign(member(mock, ID.nora), { confirmation_status: 'interested', reply_set_by: ID.olive, reply_set_at: new Date().toISOString() })
  await signIn(page, mock)
  await open(page, 'Nora')
  await expect(sheet(page).getByRole('button', { name: 'Write down their reply' })).toBeVisible()
})

for (const [hint, words] of [
  ['they_answered', 'They have answered for themselves, so only they can change it.'],
  ['trip_over', 'This trip is over.'],
] as const) {
  test(`the server's refusal "${hint}" from a screen that had not heard is shown where it was asked`, async ({ page, mock }) => {
    writable(mock)
    mock.override({ match: (t) => t === 'rpc/set_reply_for', status: 400, body: { code: 'P0001', hint, message: hint === 'trip_over' ? 'This trip is over' : 'They have answered this themselves before. Ask them to answer again.' } })
    await signIn(page, mock)
    await replyFor(page, 'Going')
    await expect(sheet(page).getByRole('alert')).toContainText(words)
  })
}
