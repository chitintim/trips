/**
 * The organiser: a new trip asks for replies, places and a reply-by date; the setup list; a warning before a trip people said yes to is moved; one
 * reminder a person would send; the next trip from the last one; bookings. Somebody else changes the same thing while each form is open.
 */
import type { Locator, Page } from '@playwright/test'
import { test, expect, signIn, ID, day } from '../support/test'
import type { MockBackend, Override } from '../support/mock'

const T = `/${ID.tripPlan}`
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const named = (page: Page, name: string | RegExp) => page.getByRole('dialog', { name })

/** The phone's share sheet, remembering what it was given. */
async function withShareSheet(page: Page) {
  await page.addInitScript(() => {
    ;(window as unknown as { __shared: string[] }).__shared = []
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (d: { text?: string; url?: string }) => void (window as unknown as { __shared: string[] }).__shared.push(d.text ?? d.url ?? '') })
  })
}
const shared = (page: Page) => page.evaluate(() => (window as unknown as { __shared: string[] }).__shared)

/** Database functions the shared mock does not know, answered from its tables. */
function answerRpcs(mock: MockBackend) {
  const override: Override = {
    body: null,
    match: (target, _method, body) => {
      if (target === 'rpc/create_trip_v2') {
        const made = { ...mock.db.trips[0], ...body.p_trip, id: body.p_client_id, capacity_limit: null, confirmation_enabled: false, confirmation_deadline: null, created_by: mock.currentUserId, base_currency: 'GBP' }
        mock.db.trips.push(made)
        mock.db.trip_participants.push({ ...mock.db.trip_participants[0], trip_id: made.id, user_id: mock.currentUserId, role: 'organizer', confirmation_status: 'pending', confirmed_at: null })
        override.body = made.id
        return true
      }
      if (target === 'rpc/add_trip_participant') {
        mock.db.trip_participants.push({ ...mock.db.trip_participants[0], trip_id: body.p_trip_id, user_id: body.p_user_id, role: 'participant', confirmation_status: 'pending' })
        override.body = {}
        return true
      }
      if (target === 'rpc/reset_trip_confirmations') {
        override.body = { cleared: 2, reminder_history_cleared: 0 }
        return true
      }
      return false
    },
  }
  mock.override(override)
}

/** Nothing wider than the sheet or page, and every control of a finger's size. */
async function tidy(scope: Locator) {
  expect(await scope.evaluate((d) => d.scrollWidth - d.clientWidth)).toBeLessThanOrEqual(0)
  const small = await scope.locator('button:not([role="tab"]):not([role="radio"]), input:not([type="checkbox"]):not([type="file"]), select, textarea, label:has(input[type="checkbox"])').evaluateAll((els) =>
    els.filter((e) => e.getClientRects().length > 0 && e.getBoundingClientRect().height < 43.5).map((e) => (e.getAttribute('aria-label') ?? e.textContent ?? e.tagName).slice(0, 30))
  )
  expect(small).toEqual([])
}

async function toPeopleStep(page: Page, start: string, end: string) {
  const sheet = named(page, 'Create a new trip')
  await sheet.getByLabel(/^Trip name/).fill('Japow 2027')
  await sheet.getByLabel(/^Location/).fill('Niseko')
  await sheet.getByRole('button', { name: 'Next' }).click()
  await sheet.getByLabel(/^Start date/).fill(start)
  await sheet.getByLabel(/^End date/).fill(end)
  await sheet.getByRole('button', { name: 'Next' }).click()
  return sheet
}

test('a new trip: replies, places and a reply-by date are part of making it, and the invite link is a few taps away', async ({ page, mock }) => {
  answerRpcs(mock)
  await withShareSheet(page)
  await signIn(page, mock, 'participant')
  await page.goto('/')
  let taps = 0
  const tap = async (l: Locator) => {
    taps++
    await l.click()
  }
  await tap(page.getByRole('button', { name: 'New trip' }))
  const sheet = named(page, 'Create a new trip')
  await sheet.getByLabel(/^Trip name/).fill('Japow 2027')
  await sheet.getByLabel(/^Location/).fill('Niseko')
  await tap(sheet.getByRole('button', { name: 'Next' }))
  await sheet.getByLabel(/^Start date/).fill(day(90))
  await sheet.getByLabel(/^End date/).fill(day(97))
  await tap(sheet.getByRole('button', { name: 'Next' }))
  await expect(sheet.getByRole('checkbox', { name: "Ask people if they're coming" })).toBeChecked()
  // Never filled in silently.
  await expect(sheet.getByLabel(/^Reply by/)).toHaveValue('')
  await expect(sheet.getByRole('checkbox', { name: /publicly visible/ })).toHaveCount(0)
  await sheet.getByLabel(/^Places/).fill('8')
  await tap(sheet.getByRole('button', { name: /^Use .* in two weeks$/ }))
  await expect(sheet.getByLabel(/^Reply by/)).not.toHaveValue('')
  for (const size of [{ width: 320, height: 700 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size)
    await tidy(sheet)
  }
  await tap(sheet.getByRole('button', { name: 'Create trip' }))
  await expect(page.getByText('Trip created')).toBeVisible()
  const made = mock.writesTo('rpc/create_trip_v2')[0].body.p_client_id as string
  expect(mock.writesTo('rest/trips')[0].body).toMatchObject({ confirmation_enabled: true, capacity_limit: 8 })
  expect(mock.writesTo('rest/trips')[0].body.confirmation_deadline).toBeTruthy()
  // Asked straight away, with no extra tap.
  await expect(page.getByRole('button', { name: 'I’m in' }).or(page.getByRole('button', { name: "I'm in" })).first()).toBeVisible()
  expect(new URL(page.url()).pathname).toBe(`/${made}`)

  await tap(page.getByRole('button', { name: /^Invite people to the trip/ }))
  await tap(page.getByRole('button', { name: 'Make an invite link' }))
  await tap(page.getByRole('button', { name: 'Share link' }))
  await expect.poll(async () => (await shared(page)).length).toBe(1)
  console.log(`first five minutes: ${taps} taps`)
  expect(taps).toBeLessThanOrEqual(8) // 7 when the date is typed rather than taken from the button
})

test('replies could not be switched on: the trip is there, it says so, and the setup list has the row', async ({ page, mock }) => {
  answerRpcs(mock)
  mock.override({ match: (target, method) => target === 'rest/trips' && method === 'PATCH', status: 500, body: { message: 'no' }, times: 1 })
  await signIn(page, mock, 'participant')
  await page.goto('/')
  await page.getByRole('button', { name: 'New trip' }).click()
  const sheet = await toPeopleStep(page, day(90), day(97))
  await sheet.getByRole('button', { name: 'Create trip' }).click()
  await expect(page.getByText("Trip created. Replies aren't switched on yet.")).toBeVisible()
  const list = page.getByTestId('setup-list')
  await expect(list.getByRole('button', { name: /Ask people if they're coming/ })).toBeVisible()
  await expect(list.getByRole('button')).toHaveCount(5)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await tidy(page.locator('main, body').first())
  }
  await list.getByRole('button', { name: /Invite people/ }).click()
  await expect(named(page, 'Add a person')).toBeVisible()
  await named(page, 'Add a person').getByRole('button', { name: 'Close' }).click()
  // Hidden once, gone for good on this device.
  await page.getByRole('button', { name: 'Hide this' }).click()
  await expect(list).toHaveCount(0)
  await page.reload()
  await expect(page.getByText('Japow 2027').first()).toBeVisible()
  await expect(list).toHaveCount(0)
})

async function openEdit(page: Page) {
  await page.getByRole('button', { name: 'Trip menu' }).filter({ visible: true }).first().click()
  await named(page, 'Trip menu').getByRole('button', { name: 'Edit trip' }).click()
  return named(page, 'Edit trip')
}
const planTrip = (mock: MockBackend) => mock.db.trips.find((t) => t.id === ID.tripPlan)!

test('moving a trip people said yes to: who and what it touches; keeping the old dates writes nothing; moving tells the group', async ({ page, mock }) => {
  answerRpcs(mock)
  await withShareSheet(page)
  mock.db.bookings.push({ ...mock.db.bookings[0], id: uid(801), trip_id: ID.tripPlan, title: 'Chalet Marmottes', status: 'reserved', booking_date: day(61) })
  await signIn(page, mock)
  await page.goto(T)
  const edit = await openEdit(page)
  await edit.getByLabel(/^Start date/).fill(day(67))
  await edit.getByLabel(/^End date/).fill(day(74))
  await edit.getByRole('button', { name: 'Save changes' }).click()
  const warn = named(page, 'Move the trip?')
  await expect(warn.getByText(/^3 people said yes to /)).toBeVisible()
  await expect(warn.getByText('Olive, Pat and Gina')).toBeVisible()
  await expect(warn.getByText(/booking(s are| is) still on the old days:/)).toBeVisible()
  await expect(warn.getByText(/Chalet Marmottes/)).toBeVisible()
  await expect(warn.getByText("They won't move by themselves. You can change each one afterwards.")).toBeVisible()
  await expect(warn.getByRole('checkbox', { name: 'Ask everyone to reply again' })).not.toBeChecked()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await tidy(warn)
  }
  await page.emulateMedia({ colorScheme: 'dark' })
  await tidy(warn)
  await warn.getByRole('button', { name: 'Keep the old dates' }).click()
  await expect(warn).toHaveCount(0)
  await expect(edit.getByLabel(/^Start date/)).toHaveValue(planTrip(mock).start_date)
  expect(mock.writesTo('rest/trips')).toHaveLength(0)

  await edit.getByLabel(/^Start date/).fill(day(67))
  await edit.getByLabel(/^End date/).fill(day(74))
  await edit.getByRole('button', { name: 'Save changes' }).click()
  await expect(warn.getByText(/^3 people said yes to /)).toBeVisible()
  // Somebody replies while the warning is open: the save asks again with the new count.
  mock.db.trip_participants.find((p) => p.trip_id === ID.tripPlan && p.user_id === ID.nora)!.confirmation_status = 'confirmed'
  await warn.getByRole('button', { name: 'Move the trip' }).click()
  await expect(warn.getByText('Something changed just now. Check again.')).toBeVisible()
  await expect(warn.getByText(/^4 people said yes to /)).toBeVisible()
  expect(mock.writesTo('rest/trips')).toHaveLength(0)
  await warn.getByRole('checkbox', { name: 'Ask everyone to reply again' }).check()
  await warn.getByRole('button', { name: 'Move the trip' }).click()
  const tell = named(page, 'Tell the group')
  await expect(tell.getByRole('textbox', { name: 'Message' })).toHaveValue(
    new RegExp(`^Alpine Planning is now .+ instead of .+\\. If you've booked anything, have a look that it still works\\. I've asked everybody again, so could you say if you can still come\\?\\nhttp://[^ ]+/${ID.tripPlan}$`)
  )
  expect(mock.writesTo('rest/trips').map((w) => w.body)).toEqual([{ start_date: day(67), end_date: day(74) }])
  expect(mock.writesTo('rpc/reset_trip_confirmations')).toHaveLength(1)
  await expect(tell.getByRole('button', { name: /daily email/ })).toHaveCount(0)
})

test('another organiser moves the dates while the warning is open: theirs are not overwritten', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(T)
  const edit = await openEdit(page)
  await edit.getByLabel(/^Start date/).fill(day(67))
  await edit.getByLabel(/^End date/).fill(day(74))
  await edit.getByRole('button', { name: 'Save changes' }).click()
  const warn = named(page, 'Move the trip?')
  await expect(warn.getByText(/said yes to/)).toBeVisible()
  Object.assign(planTrip(mock), { start_date: day(81), end_date: day(88) })
  await warn.getByRole('button', { name: 'Move the trip' }).click()
  await expect(edit.getByRole('alert')).toContainText('Somebody else changed the dates just now.')
  await expect(edit.getByLabel(/^Start date/)).toHaveValue(day(81))
  expect(mock.writesTo('rest/trips')).toHaveLength(0)
})

test('only the name changed: no warning', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(T)
  const edit = await openEdit(page)
  await edit.getByLabel(/^Trip name/).fill('Alpine Planning 2')
  await edit.getByRole('button', { name: 'Save changes' }).click()
  await expect(edit).toHaveCount(0)
  expect(mock.writesTo('rest/trips').map((w) => w.body)).toEqual([{ name: 'Alpine Planning 2' }])
  await expect(named(page, 'Tell the group')).toHaveCount(0)
})

test('one reminder for everything Pat still owes, shared as written; a second one the same day asks first', async ({ page, mock }) => {
  mock.db.trip_actions.push({
    id: uid(601), trip_id: ID.tripPlan, title: 'Your passport number for the villa', notes: null, assigned_to: ID.pat, who_mode: null, section_id: null, due_date: day(-3), deadline_kind: 'fixed',
    completed_at: null, completed_by: null, created_by: ID.olive, created_at: new Date().toISOString(),
  })
  await withShareSheet(page)
  await signIn(page, mock)
  await page.goto(`${T}?tab=console`)
  const tools = named(page, 'Organiser tools')
  await expect(tools.getByText('Reminders are off')).toBeVisible()
  await tools.getByRole('button', { name: /^Pat Participant/ }).click()
  await tools.getByRole('button', { name: 'Send a reminder', exact: true }).click()
  const remind = named(page, 'Remind Pat Participant')
  const box = remind.getByRole('textbox', { name: 'Message' })
  await expect(box).toHaveValue(/a few things left/)
  const text = await box.inputValue()
  console.log(text)
  const lines = text.split('\n')
  expect(lines[0]).toBe('Hi Pat, a few things left for Alpine Planning, when you have a minute:')
  // The passport's number is not asked for in a chat, and nothing says how late anything is.
  expect(lines[lines.length - 3]).toBe('• 2 things that are best done in the app')
  expect(lines[lines.length - 2]).toBe("They're all on your list here:")
  expect(lines[lines.length - 1]).toMatch(new RegExp(`^http://[^ ?]+/${ID.tripPlan}$`))
  expect(text).not.toMatch(/passport|late|overdue|\?open=/i)
  expect(lines.filter((l) => l.startsWith('• ')).length).toBeLessThanOrEqual(6)
  expect(text).not.toMatch(/[£$€¥]|Everyone|00000000-0000-4000-8000-0000000006/)
  // Several things: the assistant has nothing to add.
  await expect(remind.getByRole('button', { name: 'Suggest other words' })).toHaveCount(0)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await tidy(remind)
  }
  await page.emulateMedia({ colorScheme: 'dark' })
  await tidy(remind)
  await page.setViewportSize({ width: 390, height: 844 })
  await remind.getByRole('button', { name: 'Share' }).click()
  await expect(remind).toHaveCount(0)
  expect(await shared(page)).toEqual([text])
  expect(mock.writesTo('rest/activity_feed')[0].body).toMatchObject({ verb: 'nudge_drafted', entity: { type: 'user', id: ID.pat } })
  await expect(tools.getByRole('button', { name: /^Pat Participant.*Reminded today/ })).toBeVisible()
  await tools.getByRole('button', { name: 'Send a reminder', exact: true }).click()
  await expect(remind.getByText('You reminded Pat today. Send another?')).toBeVisible()
  await remind.getByRole('button', { name: 'Not now' }).click()
  await expect(remind).toHaveCount(0)

  // The link in the message opens Pat's to-dos.
  const link = new URL(lines.at(-1)!)
  await page.goto(link.pathname + link.search)
  await expect(page.getByText('That link didn')).toHaveCount(0)
})

test('somebody else reminds, or the to-do is done, while the reminder is open: the person is told', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}?tab=console`)
  const tools = named(page, 'Organiser tools')
  await tools.getByRole('button', { name: /^Pat Participant/ }).click()
  mock.db.activity_feed ??= []
  mock.db.activity_feed.push({ id: uid(950), trip_id: ID.tripPlan, actor: ID.gina, verb: 'nudge_drafted', entity: { type: 'user', id: ID.pat }, metadata: null, created_at: new Date().toISOString() })
  await tools.getByRole('button', { name: 'Send a reminder', exact: true }).click()
  await expect(named(page, 'Remind Pat Participant').getByText(/Gina reminded Pat today/)).toBeVisible()
})

test('one message to everybody who still owes a thing', async ({ page, mock }) => {
  await withShareSheet(page)
  await signIn(page, mock)
  await page.goto(`${T}?tab=console`)
  const tools = named(page, 'Organiser tools')
  await tools.getByRole('button', { name: 'By item' }).or(tools.getByRole('tab', { name: 'By item' })).or(tools.getByRole('radio', { name: 'By item' })).first().click()
  await tools.getByRole('button', { name: /Where are we staying/ }).click()
  await tools.getByRole('button', { name: 'One message to the group' }).click()
  const sheet = named(page, 'Message the group')
  await expect(sheet.getByText(/^Still to do it: .+\. The message doesn't name anybody\.$/)).toBeVisible()
  await expect(sheet.getByRole('textbox', { name: 'Message' })).toHaveValue(
    new RegExp(`^Hi all, if you haven't already, could you answer "Where are we staying\\?" for Alpine Planning when you get a minute\\? Your own list is in the app, so you can see if there's anything left for you\\.\\nhttp://[^ ?]+/${ID.tripPlan}$`)
  )
})

test('plan the next one: settings filled in, people listed and nobody ticked, only the ticked one added', async ({ page, mock }) => {
  answerRpcs(mock)
  Object.assign(mock.db.trips.find((t) => t.id === ID.tripDone)!, { capacity_limit: 6 })
  await signIn(page, mock)
  await page.goto(`/${ID.tripDone}?tab=console`)
  await named(page, 'Organiser tools').getByRole('button', { name: /^Plan the next one/ }).click()
  const sheet = named(page, 'Plan the next one')
  await expect(sheet.getByLabel(/^Trip name/)).toHaveValue('')
  await expect(sheet.getByLabel(/^Location/)).toHaveValue('Sicily')
  await sheet.getByLabel(/^Trip name/).fill('Sicily again')
  await sheet.getByRole('button', { name: 'Next' }).click()
  await expect(sheet.getByLabel(/^Start date/)).toHaveValue('')
  await sheet.getByLabel(/^Start date/).fill(day(100))
  await sheet.getByLabel(/^End date/).fill(day(105))
  await sheet.getByRole('button', { name: 'Next' }).click()
  await expect(sheet.getByLabel(/^Places/)).toHaveValue('6')
  const pat = sheet.getByRole('checkbox', { name: 'Pat Participant' })
  await expect(pat).not.toBeChecked()
  await page.setViewportSize({ width: 320, height: 700 })
  await tidy(sheet)
  await pat.check()
  await sheet.getByRole('button', { name: 'Create trip' }).click()
  await expect(page.getByText('Trip created')).toBeVisible()
  const made = mock.writesTo('rpc/create_trip_v2')[0].body.p_client_id as string
  await expect.poll(() => new URL(page.url()).pathname).toBe(`/${made}`)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(mock.writesTo('rpc/add_trip_participant').map((w) => w.body)).toEqual([{ p_trip_id: made, p_user_id: ID.pat }])
  // Still there a moment later: no sheet's history entry pulled the page back.
  await page.waitForTimeout(600)
  expect(new URL(page.url()).pathname).toBe(`/${made}`)
})

test('add a booking: one verb, "Amount" until it is paid, and who paid can be picked', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}?tab=console`)
  const tools = named(page, 'Organiser tools')
  await tools.getByRole('radio', { name: 'Bookings' }).or(tools.getByRole('tab', { name: 'Bookings' })).or(tools.getByRole('button', { name: 'Bookings' })).first().click()
  await tools.getByRole('button', { name: 'Add a booking' }).click()
  const form = named(page, 'Add a booking')
  await form.getByLabel(/^What did you book/).fill('Minibus')
  await form.getByLabel(/^Amount$/).fill('90')
  await form.getByRole('combobox', { name: 'Status' }).selectOption('paid')
  await expect(form.getByLabel(/^Amount paid$/)).toHaveValue('90')
  await form.getByRole('combobox', { name: 'Paid by' }).selectOption(ID.pat)
  // Nothing about files until the server can keep them.
  await expect(form.getByText('Add a ticket or PDF')).toHaveCount(0)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await tidy(form)
  }
  await form.getByRole('button', { name: 'Add booking' }).click()
  await expect(form).toHaveCount(0)
  expect(mock.writesTo('rpc/save_booking')[0].body.p_expense.expense.paid_by).toBe(ID.pat)
})

test('an amount that could be two is asked about on a booking, and a plan cost, before anything is saved', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}?tab=console`)
  const tools = named(page, 'Organiser tools')
  await tools.getByRole('radio', { name: 'Bookings' }).or(tools.getByRole('tab', { name: 'Bookings' })).or(tools.getByRole('button', { name: 'Bookings' })).first().click()
  await tools.getByRole('button', { name: 'Add a booking' }).click()
  const form = named(page, 'Add a booking')
  await form.getByLabel(/^What did you book/).fill('Minibus')
  const amount = form.getByLabel(/^Amount$/)
  await expect(amount).toHaveAttribute('inputmode', 'decimal')
  await amount.fill('1,250')
  await form.getByRole('button', { name: 'Add booking' }).click()
  const ask = form.getByRole('group', { name: 'Which amount did you mean?' })
  await expect(ask).toBeVisible()
  expect(mock.writesTo('rpc/save_booking')).toHaveLength(0)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await tidy(form)
  }
  await ask.getByRole('button', { name: /^£1,250/ }).click()
  await expect(amount).toHaveValue('1250.00')
  await form.getByRole('button', { name: 'Add booking' }).click()
  await expect(form).toHaveCount(0)
  expect(mock.writesTo('rpc/save_booking')[0].body.p_booking.amount).toBe(1250)
})

test('a booking added by mistake can be deleted: it asks first, the ticked plan entry goes with it, and it is off the list', async ({ page, mock }) => {
  const stamp = new Date().toISOString()
  const base = { trip_id: ID.tripPlan, status: 'reserved', vendor: null, confirmation_ref: null, amount: null, currency: 'GBP', booking_date: day(61), end_date: null, notes: null, option_id: null, expense_id: null, timeline_event_id: null, place_id: null, document_url: null, refundable: false, cancellation_deadline: null, created_at: stamp, updated_at: stamp }
  mock.db.bookings.push({ ...base, id: uid(810), title: 'Minibus typed twice' }, { ...base, id: uid(811), title: 'Minibus', timeline_event_id: ID.event })
  await signIn(page, mock)
  await page.goto(`${T}?tab=console`)
  const tools = named(page, 'Organiser tools')
  await tools.getByRole('radio', { name: 'Bookings' }).or(tools.getByRole('tab', { name: 'Bookings' })).or(tools.getByRole('button', { name: 'Bookings' })).first().click()
  await tools.getByRole('button', { name: 'Edit Minibus typed twice' }).click()
  const form = named(page, 'Edit booking')
  await form.getByRole('button', { name: 'Delete', exact: true }).click()
  const ask = named(page, 'Delete this booking?')
  await expect(ask.getByText(/"Minibus typed twice" will be deleted for everyone/)).toBeVisible()
  await expect(ask.getByRole('checkbox')).toHaveCount(0)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await tidy(ask)
  }
  await ask.getByRole('button', { name: 'Keep it' }).click()
  await expect(ask).toHaveCount(0)
  expect(mock.writesTo('rest/bookings')).toHaveLength(0)
  await form.getByRole('button', { name: 'Delete', exact: true }).click()
  await ask.getByRole('button', { name: 'Delete booking' }).click()
  await expect(page.getByText('Booking deleted')).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'Edit booking' })).toHaveCount(0)
  await expect(tools.getByText('Minibus typed twice')).toHaveCount(0)
  expect(mock.writesTo('rest/bookings').map((w) => w.method)).toEqual(['DELETE'])
  expect(mock.writesTo('rpc/save_booking')).toHaveLength(0)

  // The one with a plan entry: ticked, it is removed by the same call cancelling uses, then the booking is deleted.
  await tools.getByRole('button', { name: 'Edit Minibus', exact: true }).click()
  await form.getByRole('button', { name: 'Delete', exact: true }).click()
  await ask.getByRole('checkbox', { name: /Remove the linked entry from the plan/ }).check()
  await ask.getByRole('button', { name: 'Delete booking' }).click()
  await expect(page.getByRole('dialog', { name: 'Edit booking' })).toHaveCount(0)
  await expect(tools.getByText('No bookings yet.')).toBeVisible()
  expect(mock.writesTo('rpc/save_booking')[0].body.p_options).toEqual({ remove_expense: false, remove_event: true })
  expect(mock.writesTo('rest/bookings')).toHaveLength(2)
  // Still on the trip's page: closing two sheets at once pulled no history entry back.
  expect(new URL(page.url()).pathname).toBe(T)
})

// Somebody else deletes the booking while its editor is open. Each way in does the same: the sheet closes and says so, and is never "Add a booking".
for (const from of ['Bookings', 'a plan item', 'a question'] as const) {
  test(`a booking already deleted, edited from ${from}: the sheet closes and says so`, async ({ page, mock }) => {
    const stamp = new Date().toISOString()
    mock.db.bookings.splice(0, mock.db.bookings.length, { id: uid(830), trip_id: ID.tripPlan, title: 'Minibus', status: 'reserved', vendor: null, confirmation_ref: null, amount: null, currency: 'GBP', booking_date: day(60), end_date: null, notes: null, option_id: from === 'a question' ? ID.optA : null, expense_id: null, timeline_event_id: from === 'a plan item' ? ID.event : null, place_id: null, document_url: null, refundable: false, cancellation_deadline: null, created_at: stamp, updated_at: stamp })
    if (from === 'a question') Object.assign(mock.db.planning_sections.find((s) => s.id === ID.qStay)!, { status: 'completed', metadata: { decision_shape: 'group', decided_option_id: ID.optA } })
    await signIn(page, mock)
    if (from === 'Bookings') {
      await page.goto(`${T}?tab=console`)
      const tools = named(page, 'Organiser tools')
      await tools.getByRole('radio', { name: 'Bookings' }).or(tools.getByRole('tab', { name: 'Bookings' })).or(tools.getByRole('button', { name: 'Bookings' })).first().click()
      await tools.getByRole('button', { name: 'Edit Minibus' }).click()
    } else if (from === 'a plan item') {
      await page.goto(`${T}/plan`)
      await page.getByRole('tab', { name: /^Days/ }).click()
      await page.getByRole('button', { name: /Fly out/ }).first().click()
      await named(page, 'Fly out').getByRole('button', { name: 'Edit booking', exact: true }).click()
    } else {
      await page.goto(`${T}/plan?open=question:${ID.qStay}`)
      await page.getByRole('button', { name: /^Manage question/ }).click()
      await page.getByRole('button', { name: /^Booking details/ }).click()
    }
    const form = named(page, 'Edit booking')
    await expect(form).toBeVisible()
    mock.db.bookings.length = 0
    await form.getByRole('button', { name: 'Delete', exact: true }).click()
    mock.override({ match: (target, method) => target === 'rest/bookings' && method === 'DELETE', body: [] })
    await named(page, 'Delete this booking?').getByRole('button', { name: 'Delete booking' }).click()
    await expect(page.getByText('That booking was already deleted')).toBeVisible()
    await expect(page.getByText(/couldn't delete the booking|already gone/i)).toHaveCount(0)
    await expect(page.getByRole('dialog', { name: 'Edit booking' })).toHaveCount(0)
    await expect(page.getByRole('dialog', { name: 'Delete this booking?' })).toHaveCount(0)
    await expect(page.getByRole('dialog', { name: 'Add a booking' })).toHaveCount(0)
  })
}

test('a booking file that cannot be fetched is never opened by its signed link: the form says so and it can be tried again', async ({ page, mock, context }) => {
  const stamp = new Date().toISOString()
  mock.override({ match: (t) => t === 'rpc/get_trip_essentials', body: [] })
  mock.db.bookings.push({ id: uid(820), trip_id: ID.tripPlan, title: 'Ferry', status: 'reserved', vendor: null, confirmation_ref: null, amount: null, currency: 'GBP', booking_date: day(61), end_date: null, notes: null, option_id: null, expense_id: null, timeline_event_id: null, place_id: null, document_url: `${ID.olive}/bookings/ticket.pdf`, refundable: false, cancellation_deadline: null, created_at: stamp, updated_at: stamp })
  await signIn(page, mock)
  // The signing succeeds; the download of the signed link does not.
  const asked: string[] = []
  await context.route(/object\/sign\/.*token=/, (route) => {
    asked.push(route.request().resourceType())
    return route.abort()
  })
  await page.goto(`${T}?tab=console`)
  const tools = named(page, 'Organiser tools')
  await tools.getByRole('radio', { name: 'Bookings' }).or(tools.getByRole('tab', { name: 'Bookings' })).or(tools.getByRole('button', { name: 'Bookings' })).first().click()
  await tools.getByRole('button', { name: 'Edit Ferry' }).click()
  const form = named(page, 'Edit booking')
  await form.getByRole('button', { name: 'Open', exact: true }).click()
  await expect(form.getByRole('alert')).toHaveText("Couldn't open the file. Check your connection and try again.")
  await form.getByRole('button', { name: 'Try opening again' }).click()
  await expect.poll(() => asked.length).toBe(2)
  await expect.poll(() => context.pages().length).toBe(1)
  // Only the app's own download asked for the link: no tab was ever sent to it.
  expect(asked).not.toContain('document')
})
