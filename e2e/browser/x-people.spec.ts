/* eslint-disable @typescript-eslint/no-explicit-any -- loosely typed test data */
/** Who has not joined or has no place, replying for somebody, what was sent, the trip card, "Tell the group" and the waitlist's buttons. */
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { APP_URL } from '../support/env'
import type { MockBackend } from '../support/mock'
import { test, expect, signIn, ID, day } from '../support/test'

/** True only until the hooks over get_trip_emails and get_unplaced_people are built: while they are a stub, nothing they feed is drawn. */
const NO_CONTACTS = readFileSync('src/lib/queries/useTripContacts.ts', 'utf8').includes('STUB (contract')

const T = `/${ID.tripPlan}`
const sheet = (page: Page) => page.getByRole('dialog').last()
const member = (mock: MockBackend, id: string) => mock.db.trip_participants.find((p: any) => p.trip_id === ID.tripPlan && p.user_id === id) as any
const user = (mock: MockBackend, id: string) => mock.db.users.find((u: any) => u.id === id) as any
const row = (page: Page, name: string) => page.getByTestId('person-row').filter({ hasText: name })
const link = (mock: MockBackend, state = 'live') =>
  mock.db.invitations.push({ id: 'inv-1', trip_id: ID.tripPlan, code: 'LIVECODE', created_by: ID.olive, created_by_name: 'Olive', created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86_400_000).toISOString(), max_uses: 30, current_uses: 0, revoked_at: null, multi_use: true, state })
/** The two calls that are for organisers. (Addresses in the embeds of other reads are not this package's.) */
const asked = (mock: MockBackend) => mock.log.filter((l) => /get_trip_emails|get_unplaced_people/.test(l))

async function withShareSheet(page: Page) {
  await page.addInitScript(() => {
    ;(window as any).__shared = []
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (d: { text?: string }) => void (window as any).__shared.push(d.text ?? '') })
  })
}

test('a member sees none of it and never asks for an address', async ({ page, mock }) => {
  mock.notJoined.add(ID.nora)
  mock.unplaced.add(ID.gina)
  await signIn(page, mock, 'participant')
  await page.goto(`${T}/people`)
  await row(page, 'Nora').click()
  await expect(sheet(page).getByText('Travel', { exact: true })).toBeVisible()
  await expect(page.getByText(/hasn't joined yet|said yes after replies closed/)).toHaveCount(0)
  await expect(page.getByText(user(mock, ID.nora).email)).toHaveCount(0)
  expect(asked(mock)).toEqual([])
})

test('somebody who has not joined: the list, their sheet and the trip link to send', async ({ page, mock }) => {
  test.skip(NO_CONTACTS, 'needs useTripEmails')
  mock.notJoined.add(ID.nora)
  link(mock)
  await withShareSheet(page)
  await signIn(page, mock)
  await page.goto(`${T}/people`)
  await expect(row(page, 'Nora')).toContainText("hasn't joined yet")
  await expect(row(page, 'Pat')).not.toContainText("hasn't joined yet")
  await row(page, 'Nora').click()
  const person = page.getByRole('dialog', { name: /^Nora/ })
  await expect(person.getByText("Nora hasn't joined yet. No emails go out to somebody who hasn't opened the trip link.")).toBeVisible()
  await expect(person.getByRole('button', { name: 'Send a reminder' })).toHaveCount(0)
  await person.getByRole('button', { name: 'Send the trip link' }).click()
  const send = page.getByRole('dialog', { name: 'Send Nora the trip link' })
  const olive = user(mock, ID.olive).first_name
  const message = `${olive} has invited you to Alpine Planning on Trips. Tap to join and say if you're coming: ${APP_URL}/join/LIVECODE`
  await expect(send.getByRole('textbox', { name: 'Message' })).toHaveValue(message)
  await send.getByRole('button', { name: 'Share' }).click()
  await expect.poll(() => page.evaluate(() => (window as any).__shared)).toEqual([message])
})

test('with no live link, or one another organiser just switched off, "Send the trip link" leads to the invite panel', async ({ page, mock }) => {
  test.skip(NO_CONTACTS, 'needs useTripEmails')
  mock.notJoined.add(ID.nora)
  link(mock)
  await signIn(page, mock)
  await page.goto(`${T}/people`)
  await row(page, 'Nora').click()
  await expect(sheet(page).getByRole('button', { name: 'Send the trip link' })).toBeVisible()
  Object.assign(mock.db.invitations[0], { state: 'revoked', revoked_at: new Date().toISOString() })
  await sheet(page).getByRole('button', { name: 'Send the trip link' }).click()
  await expect(page.getByRole('dialog', { name: 'Share an invite link' }).getByRole('button', { name: 'Make an invite link' })).toBeVisible()
})

test('an address is drawn beside a name only when two people share it, and in the person’s sheet', async ({ page, mock }) => {
  test.skip(NO_CONTACTS, 'needs useTripEmails')
  Object.assign(user(mock, ID.gina), { full_name: user(mock, ID.pat).full_name })
  await signIn(page, mock)
  await page.goto(`${T}/people`)
  await expect(page.getByTestId('person-row').filter({ hasText: user(mock, ID.pat).email })).toHaveCount(1)
  await expect(page.getByTestId('person-row').filter({ hasText: user(mock, ID.gina).email })).toHaveCount(1)
  await expect(page.getByText(user(mock, ID.nora).email)).toHaveCount(0)
  await row(page, 'Nora').click()
  await expect(sheet(page).getByText(user(mock, ID.nora).email)).toBeVisible()
})

test('give them a place: nothing by opening the sheet; a second organiser hears that it is done', async ({ page, mock }) => {
  test.skip(NO_CONTACTS, 'needs useUnplacedPeople')
  mock.unplaced.add(ID.gina)
  // The other organiser got there first: the database answers false and nothing is left to give.
  mock.override({
    match: (t) => {
      if (t !== 'rpc/grant_trip_place') return false
      mock.unplaced.delete(ID.gina)
      return true
    },
    body: false,
  })
  await signIn(page, mock)
  await page.goto(`${T}/people`)
  const first = user(mock, ID.gina).first_name
  await page.getByRole('button', { name: `${first} said yes after replies closed` }).click()
  const person = page.getByRole('dialog', { name: new RegExp(`^${first}`) })
  await expect(person.getByText('No door codes, tickets or payment details until you give them their place.')).toBeVisible()
  expect(mock.writesTo('rpc/grant_trip_place')).toHaveLength(0)
  await person.getByRole('button', { name: 'Give them a place' }).click()
  await expect(page.getByText(`${first} has their place`).first()).toBeVisible()
  await expect(person.getByRole('button', { name: 'Give them a place' })).toHaveCount(0)
  expect(mock.writesTo('rpc/grant_trip_place').map((w) => w.body)).toEqual([{ p_trip_id: ID.tripPlan, p_user_id: ID.gina }])
})

test('waiting on somebody who has not joined: said where "Reminded" was, and the message to everybody still names them', async ({ page, mock }) => {
  test.skip(NO_CONTACTS, 'needs useTripEmails')
  mock.notJoined.add(ID.nora)
  await signIn(page, mock)
  await page.goto(`${T}?tab=console`)
  const panel = page.getByRole('dialog').last()
  const nora = panel.getByRole('button', { name: new RegExp(`^${user(mock, ID.nora).full_name}`) })
  await expect(nora).toContainText("hasn't joined yet")
  await nora.click()
  await expect(panel.getByText(`${user(mock, ID.nora).first_name} hasn't joined yet. No emails go out to somebody who hasn't opened the trip link.`)).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Send the trip link' })).toBeVisible()
})

test('adding somebody says to send them the link', async ({ page, mock }) => {
  test.skip(NO_CONTACTS, 'needs useTripEmails')
  mock.override({ match: (t) => t === 'rpc/list_addable_people', body: [{ id: 'u-new', full_name: 'Rosa Lind', first_name: 'Rosa', last_name: 'Lind', avatar_url: null, avatar_data: null, was_removed: false }] })
  mock.override({ match: (t) => t === 'rpc/add_trip_participant', status: 204 })
  await signIn(page, mock)
  await page.goto(`${T}/people`)
  await page.getByRole('button', { name: /^Invite someone/ }).click()
  await sheet(page).getByRole('button', { name: 'Add someone who already has an account' }).click()
  await sheet(page).getByRole('button', { name: 'Add to the trip' }).click()
  await expect(page.getByText('Send them the trip link: until they open it, they get no emails.')).toBeVisible()
})

test('replying for somebody: a refusal stays in the sheet with the choice taken back', async ({ page, mock }) => {
  for (const p of mock.db.trip_participants) Object.assign(p, { reply_set_by: null, reply_set_at: null })
  // They answered for themselves while the sheet was open.
  mock.override({ match: (t) => t === 'rpc/set_reply_for', status: 400, body: { code: 'P0001', hint: 'they_said_no', message: 'They said they are not going themselves. Ask them to change it.' } })
  await signIn(page, mock)
  await page.goto(`${T}/people`)
  await row(page, 'Nora').click()
  await sheet(page).getByRole('button', { name: 'Write down their reply' }).click()
  const reply = page.getByRole('dialog', { name: 'Reply for Nora' })
  await reply.getByRole('radio', { name: /^Going/ }).click()
  await reply.getByRole('button', { name: 'Save reply' }).click()
  await expect(reply.getByRole('alert')).toHaveText('They said they are not going themselves. Ask them to change it.')
  await expect(reply.getByRole('radio', { name: /^Going/ })).not.toBeChecked()
  await expect(page.getByText("Couldn't save their reply")).toHaveCount(0)
})

test('the message goes on the invitation only when the box is ticked', async ({ page, mock }) => {
  Object.assign(mock.db.trips[0], { confirmation_message: 'Firm yeses by Friday please.', message_on_invite: false, message_on_invite_by: null })
  await signIn(page, mock)
  await page.goto(`${T}/people`)
  await page.getByRole('button', { name: /^Replies and places/ }).click()
  await sheet(page).getByRole('button', { name: /^More/ }).click()
  const box = sheet(page).getByRole('checkbox', { name: 'Show this on the invitation too' })
  await expect(box).not.toBeChecked()
  await expect(sheet(page).getByText('Only people on the trip see it.')).toBeVisible()
  await box.check()
  await expect(sheet(page).getByText('Anyone with the invite link can read this message, including later changes. Leave out addresses, codes and phone numbers.')).toBeVisible()
  await sheet(page).getByLabel('Message to the group (optional)').fill(`Door code is 4471#. ${'x'.repeat(500)}`)
  await expect(sheet(page).getByText('The invitation shows the first 500 characters.')).toBeVisible()
  await expect(sheet(page).getByText('This looks like a code or a password. Anyone with the invite link can read it.')).toBeVisible()
  await sheet(page).getByRole('button', { name: /^Save/ }).click()
  await expect.poll(() => mock.writesTo('rest/trips').length).toBe(1)
  expect(mock.writesTo('rest/trips')[0].body).toMatchObject({ message_on_invite: true })
})

test('what was sent: the server’s three reasons, and the trip link beside somebody who has not joined', async ({ page, mock }) => {
  mock.notJoined.add(ID.nora)
  link(mock)
  const sent = (id: string, user_id: string, detail: string | null, extra: Record<string, unknown> = {}) => ({
    id, trip_id: ID.tripPlan, user_id, kind: 'pending_rsvp', entity_type: null, entity_id: null, channel: detail ? 'skipped' : 'email', dedupe_key: id, sent_at: new Date().toISOString(), status: detail ? 'skipped' : 'sent', title: null, detail, ...extra,
  })
  mock.db.notifications.push(
    sent('n1', ID.nora, 'not_joined'),
    sent('n2', ID.nora, 'not_joined'),
    sent('n3', ID.pat, 'personal_off'),
    sent('n4', ID.gina, 'no_email'),
    sent('n5', ID.pat, null, { kind: 'group_update' })
  )
  await signIn(page, mock)
  await page.goto(`${T}?tab=console`)
  const panel = page.getByRole('dialog').last()
  await panel.getByRole('button', { name: /^Emails/ }).or(panel.getByRole('tab', { name: /^Emails/ })).or(panel.getByRole('radio', { name: /^Emails/ })).click()
  await expect(panel.getByText('They haven’t joined the trip yet').first()).toBeVisible()
  await expect(panel.getByText('They turned these emails off')).toBeVisible()
  await expect(panel.getByText('They have no email address')).toBeVisible()
  await expect(panel.locator('[data-row]').filter({ hasText: 'Message from an organiser' })).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Send the trip link' })).toHaveCount(1)
})

test('the trip card says a payment needs an answer', async ({ page, mock }) => {
  const trip = { ...mock.db.trips[0] }
  mock.override({ match: (t) => t === 'rpc/my_dashboard', body: [{ trip, is_member: true, my_role: 'organizer', going: 3, invited: 1, participant_count: 5, capacity: null, attention: 3, attention_items: [{ kind: 'respond_payment', n: 2 }, { kind: 'confirm_payment', n: 1 }] }] })
  await signIn(page, mock)
  await page.goto('/')
  await expect(page.getByText('Confirm a payment · Answer about 2 payments')).toBeVisible()
})

test('moving a trip with group messages on: a saved code keeps the sheet open with the text', async ({ page, mock }) => {
  let refuse = true
  mock.override({ match: (t) => t === 'rpc/group_updates_go_out', body: true })
  mock.override({ match: (t) => t === 'rest/trip_updates', body: [] })
  mock.override({ match: (t) => t === 'rpc/tell_group' && refuse, status: 400, body: { code: '22023', hint: 'holds_code', message: 'That message has a saved code or number in it. Take it out: people who are going can see it on Today.' } })
  mock.override({ match: (t) => t === 'rpc/tell_group' && !refuse, body: { id: 'u1', created_at: new Date().toISOString(), replayed: false } })
  await signIn(page, mock)
  await page.goto(T)
  await page.getByRole('button', { name: 'Trip menu' }).filter({ visible: true }).first().click()
  await page.getByRole('dialog', { name: 'Trip menu' }).getByRole('button', { name: 'Edit trip' }).click()
  const edit = page.getByRole('dialog', { name: 'Edit trip' })
  await edit.getByLabel(/^Start date/).fill(day(67))
  await edit.getByLabel(/^End date/).fill(day(74))
  await edit.getByRole('button', { name: 'Save changes' }).click()
  await page.getByRole('dialog', { name: 'Move the trip?' }).getByRole('button', { name: 'Move the trip' }).click()
  const tell = page.getByRole('dialog', { name: 'Tell the group' })
  const box = tell.getByRole('textbox', { name: 'Message' })
  await expect(box).toHaveValue(/has moved to/)
  await box.fill('New dates. The door is 4471.')
  await tell.getByRole('button', { name: 'Put it in the next daily email' }).click()
  await expect(page.getByText('That message has a saved code or number in it.', { exact: false })).toBeVisible()
  await expect(box).toHaveValue('New dates. The door is 4471.')
  refuse = false
  await box.fill('New dates, see the plan.')
  await tell.getByRole('button', { name: 'Put it in the next daily email' }).click()
  await expect(tell).toHaveCount(0)
})

test('the waitlist row and the button under it are at least 8px apart', async ({ page, mock }) => {
  Object.assign(mock.db.trips[0], { capacity_limit: 3 })
  Object.assign(member(mock, ID.wanda), { waitlist_offer_expires_at: new Date(Date.now() + 86_400_000).toISOString() })
  await signIn(page, mock)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto(`${T}/people`)
    const button = page.getByRole('button', { name: 'Withdraw offer' })
    await expect(button).toBeVisible()
    const name = row(page, user(mock, ID.wanda).first_name)
    const gap = (await button.boundingBox())!.y - ((await name.boundingBox())!.y + (await name.boundingBox())!.height)
    expect(gap).toBeGreaterThanOrEqual(8)
  }
})
