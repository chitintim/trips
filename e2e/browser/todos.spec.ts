/**
 * The To-dos sheet and Organiser tools: making, ticking, taking and giving back a to-do; what somebody who has not answered "Are you coming?" sees;
 * and the sizes and spacing that matter on a small phone.
 */
import type { Locator, Page } from '@playwright/test'
import { test, expect, signIn, ID, day } from '../support/test'
import { openAdd } from '../support/app'
import type { MockBackend } from '../support/mock'

const T = `/${ID.tripPlan}`
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const dialog = (page: Page) => page.getByRole('dialog').last()
const todosSheet = (page: Page) => page.getByRole('dialog', { name: 'Shared to-dos' })

function addTodo(mock: MockBackend, n: number, title: string, extra: Record<string, unknown> = {}) {
  mock.db.trip_actions.push({
    id: uid(n), trip_id: ID.tripPlan, title, notes: null, assigned_to: null, who_mode: null, section_id: null, due_date: day(30), deadline_kind: 'fixed',
    completed_at: null, completed_by: null, created_by: ID.olive, created_at: new Date().toISOString(), ...extra,
  })
}

/** Buttons, tick circles and fields smaller than 44px, and pairs in different rows closer than 8px. */
async function tooSmallOrClose(scope: Locator) {
  return scope.evaluate((root) => {
    const els = [...root.querySelectorAll<HTMLElement>('button, a[href], input:not([type="checkbox"]):not([type="radio"]), select, textarea')].filter(
      (e) => e.getClientRects().length > 0 && !e.closest('p') && !e.closest('[inert]')
    )
    const name = (e: HTMLElement) => (e.getAttribute('aria-label') ?? e.textContent ?? e.tagName).trim().slice(0, 30)
    const small = els.filter((e) => Math.round(e.getBoundingClientRect().height) < 44 || Math.round(e.getBoundingClientRect().width) < 44).map(name)
    const close: string[] = []
    els.forEach((a, i) =>
      els.slice(i + 1).forEach((b) => {
        const rowA = a.closest('[data-row]')
        const rowB = b.closest('[data-row]')
        if ((rowA && rowB) || a.closest('[role="tablist"]')?.contains(b)) return // one row, or two list rows: rows may touch
        if (name(a) === 'Close' || name(b) === 'Close') return // the sheet's X is above the scrolling body: rows scrolled up pass under it
        const x = a.getBoundingClientRect()
        const y = b.getBoundingClientRect()
        const gap = Math.max(y.left - x.right, x.left - y.right, y.top - x.bottom, x.top - y.bottom)
        if (gap < 7.5) close.push(`${name(a)} | ${name(b)} (${Math.round(gap)})`)
      })
    )
    return { small, close, sideways: root.scrollWidth - root.clientWidth }
  })
}

test('make a to-do in the sheet: it says so, "View" finds it, and it is ticked off', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}?open=todos-all`)
  await todosSheet(page).getByRole('button', { name: 'New to-do' }).click()
  const form = page.getByRole('dialog', { name: 'New to-do' })
  // A form that is not filled in keeps its button and says what is missing.
  await form.getByRole('button', { name: 'Add to-do' }).click()
  await expect(form.getByRole('alert')).toHaveText('Add a title.')
  await form.getByRole('textbox', { name: /^Title/ }).fill('Pack the boots')
  await form.getByRole('combobox', { name: 'When' }).selectOption('before')
  await form.getByRole('button', { name: 'Add to-do' }).click()
  await expect(form).toHaveCount(0)
  await expect(page.getByText('To-do added')).toBeVisible()
  await expect(page.getByRole('button', { name: 'View' })).toBeVisible()
  expect(mock.writesTo('rest/trip_actions')[0].body).toMatchObject({ title: 'Pack the boots', deadline_kind: 'before_trip', due_date: null })
  await expect(todosSheet(page).getByText('Pack the boots')).toBeVisible()

  await todosSheet(page).getByRole('checkbox', { name: /Mark yours done for "Pack the boots"/ }).click()
  await expect.poll(() => mock.writesTo('rest/trip_action_completions').length).toBe(1)
})

test('New to-do from the Add sheet uses the same form', async ({ page, mock }) => {
  test.fixme(process.env.REDESIGN !== '1', 'needs D1')
  await signIn(page, mock)
  await page.goto(T)
  await openAdd(page, 'To-do')
  const form = page.getByRole('dialog', { name: 'New to-do' })
  await form.getByRole('textbox', { name: /^Title/ }).fill('Book the transfer')
  await form.getByRole('button', { name: 'Add to-do' }).click()
  await page.getByRole('button', { name: 'View' }).click()
  await expect(todosSheet(page).getByText('Book the transfer')).toBeVisible()
})

test('take an up-for-grabs to-do, then give it back', async ({ page, mock }) => {
  addTodo(mock, 601, 'Book the airport transfer', { who_mode: 'anyone' })
  // The mock answers claim_todo but changes no row, so the test does what the database function does.
  mock.override({
    match: (target, _method, body) => {
      if (target === 'rpc/claim_todo') mock.db.trip_actions.find((a) => a.id === body.p_id)!.assigned_to = body.p_action === 'claim' ? ID.pat : null
      return false
    },
  })
  await signIn(page, mock, 'participant')
  await page.goto(`${T}?open=todos-all`)
  const sheet = todosSheet(page)
  const grabs = sheet.getByRole('region', { name: /Up for grabs/ })
  await grabs.getByRole('button', { name: "I'll do it" }).click()
  const yours = sheet.getByRole('region', { name: /^Yours/ })
  await expect(yours.getByText("You're on it")).toBeVisible()
  await yours.getByRole('button', { name: /Book the airport transfer.*You're on it/ }).click()
  await page.getByRole('dialog', { name: 'To-do', exact: true }).getByRole('button', { name: 'Give it back' }).click()
  await expect(grabs.getByText('Book the airport transfer')).toBeVisible()
  expect(mock.writesTo('rpc/claim_todo')).toHaveLength(2)
})

test('before replying, to-dos wait under "After you reply", nothing is called overdue, and they can still be ticked', async ({ page, mock }) => {
  addTodo(mock, 602, 'Send your passport number', { due_date: day(-5) })
  await signIn(page, mock, 'nora')
  await page.goto(`${T}?open=todos-all`)
  const sheet = todosSheet(page)
  const waiting = sheet.getByRole('region', { name: /After you reply/ })
  await expect(waiting.getByText('Send your passport number')).toBeVisible()
  await expect(waiting.getByText("These only matter if you're coming.")).toBeVisible()
  await expect(sheet.getByRole('region', { name: /^Yours/ })).toHaveCount(0)
  await expect(sheet).not.toContainText(/overdue/i)
  await waiting.getByRole('button', { name: /Send your passport number/ }).click()
  await expect(page.getByRole('dialog', { name: 'To-do', exact: true })).not.toContainText(/overdue/i)
  await page.getByRole('dialog', { name: 'To-do', exact: true }).getByRole('button', { name: 'Close' }).click()
  await waiting.getByRole('checkbox', { name: /Send your passport number/ }).click()
  await expect.poll(() => mock.writesTo('rest/trip_action_completions').length).toBe(1)
})

test('"Not sure yet" is a reply: the same to-do is then yours, and overdue', async ({ page, mock }) => {
  addTodo(mock, 602, 'Send your passport number', { due_date: day(-5) })
  mock.db.trip_participants.find((p) => p.user_id === ID.nora)!.confirmation_status = 'interested'
  await signIn(page, mock, 'nora')
  await page.goto(`${T}?open=todos-all`)
  const yours = todosSheet(page).getByRole('region', { name: /^Yours/ })
  await expect(yours.getByText(/Overdue by 5 days/)).toBeVisible()
})

test('20 to-dos on a 320px phone: nothing under 44px, nothing closer than 8px, no sideways scroll', async ({ page, mock }) => {
  for (let i = 0; i < 20; i++) addTodo(mock, 610 + i, `To-do number ${i + 1} with a title long enough to wrap onto a second line`, i % 4 === 0 ? { who_mode: 'anyone' } : {})
  await signIn(page, mock)
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto(`${T}?open=todos-all`)
  await expect(todosSheet(page).getByText('To-do number 20', { exact: false })).toBeVisible()
  expect(await tooSmallOrClose(todosSheet(page))).toEqual({ small: [], close: [], sideways: 0 })
})

test('Organiser tools at 320px: four views on one line, one reminder button per person, 12 people', async ({ page, mock }) => {
  for (let i = 0; i < 12; i++) {
    const id = uid(20 + i)
    mock.db.users.push({ ...mock.db.users[1], id, email: `person${i}@example.test`, full_name: `Person Number${i}`, first_name: 'Person' })
    mock.db.trip_participants.push({ ...mock.db.trip_participants[1], user_id: id })
  }
  addTodo(mock, 603, 'Send your passport number', { due_date: day(-5) })
  await signIn(page, mock)
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto(`${T}?tab=console`)
  const tools = page.getByRole('dialog', { name: 'Organiser tools' })
  const tabs = ['Waiting on', 'Bookings', 'Activity', 'Emails']
  for (const name of tabs) await expect(tools.getByRole('tab', { name })).toBeVisible()
  // Read all four at once: the sheet slides in, so boxes read one after another would differ.
  const boxes = await tools.getByRole('tablist').first().evaluate((list) =>
    [...list.children].map((t) => ({ name: t.textContent, top: Math.round(t.getBoundingClientRect().top), right: t.getBoundingClientRect().right, squeezed: t.scrollWidth - t.clientWidth }))
  )
  expect(boxes.map((b) => b.name)).toEqual(tabs)
  expect(new Set(boxes.map((b) => b.top)).size, 'the four views share one line').toBe(1)
  expect(boxes.filter((b) => b.right > 320 || b.squeezed > 0), 'none is squeezed or off the screen').toEqual([])

  const person = tools.getByRole('button', { name: /Person Number3.*overdue/ })
  await expect(person).toHaveAttribute('aria-expanded', 'false')
  await expect(tools.getByRole('button', { name: 'Send a reminder' })).toHaveCount(0)
  await person.click()
  await expect(tools.getByRole('button', { name: 'Send a reminder' })).toHaveCount(1)
  expect((await tools.getByRole('button', { name: 'Send a reminder' }).boundingBox())!.height).toBeGreaterThanOrEqual(44)
  expect(await tooSmallOrClose(tools)).toEqual({ small: [], close: [], sideways: 0 })

  for (const name of tabs.slice(1)) {
    await tools.getByRole('tab', { name }).click()
    await expect(tools.getByRole('status', { name: 'Loading' })).toHaveCount(0)
    expect(await tooSmallOrClose(tools), name).toEqual({ small: [], close: [], sideways: 0 })
  }
})

test('a booking: the money deadline comes first, says "Booked", and its optional parts open from rows', async ({ page, mock }) => {
  const booking = (n: number, title: string, cancellation: string | null) => ({
    id: uid(n), trip_id: ID.tripPlan, title, vendor: null, confirmation_ref: null, booked_by: ID.olive, amount: 300, currency: 'GBP', booking_date: day(60), end_date: null,
    status: 'reserved', cancellation_deadline: cancellation, refundable: false, notes: null, option_id: null, place_id: null, expense_id: null, timeline_event_id: null,
    document_url: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  })
  mock.db.bookings.push(booking(801, 'Train passes', null), booking(802, 'Villa', new Date(Date.now() + 3 * 86_400_000).toISOString()))
  await signIn(page, mock)
  await page.goto(`${T}?tab=console`)
  const tools = page.getByRole('dialog', { name: 'Organiser tools' })
  await tools.getByRole('tab', { name: 'Bookings' }).click()
  const rows = tools.locator('[data-row]')
  await expect(rows.first()).toContainText('Villa')
  await expect(rows.first()).toContainText('Free cancellation until')
  await expect(rows.first()).toContainText('Booked')
  await rows.filter({ hasText: 'Train passes' }).getByRole('button').click()
  const editor = dialog(page)
  await expect(editor.getByRole('textbox', { name: 'Vendor' })).toHaveCount(0)
  await editor.getByRole('button', { name: 'Vendor and reference' }).click()
  await expect(editor.getByRole('textbox', { name: 'Vendor' })).toBeVisible()
})
