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

test('"Not sure yet" is a reply: your own to-do is then yours and overdue; one for everyone waits under "If you decide to come"', async ({ page, mock }) => {
  addTodo(mock, 602, 'Send your passport number', { due_date: day(-5) })
  addTodo(mock, 604, 'Return the spare key', { due_date: day(-5), assigned_to: ID.nora, who_mode: 'one' })
  mock.db.trip_participants.find((p) => p.user_id === ID.nora)!.confirmation_status = 'interested'
  await signIn(page, mock, 'nora')
  await page.goto(`${T}?open=todos-all`)
  const sheet = todosSheet(page)
  const yours = sheet.getByRole('region', { name: /^Yours/ })
  await expect(yours.getByText(/Was due \d+ \w{3}/)).toBeVisible()
  await expect(yours).not.toContainText('Send your passport number')
  const waiting = sheet.getByRole('region', { name: /If you decide to come/ })
  await expect(waiting.getByText('Send your passport number')).toBeVisible()
  await expect(waiting).not.toContainText(/overdue/i)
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
  await expect(tools.getByRole('button', { name: /Send a reminder/ })).toHaveCount(0)
  await person.click()
  // The button under the list, for the first; each line that may be reminded about is a row of its own.
  await expect(tools.getByRole('button', { name: 'Send a reminder', exact: true })).toHaveCount(1)
  expect((await tools.getByRole('button', { name: 'Send a reminder', exact: true }).boundingBox())!.height).toBeGreaterThanOrEqual(44)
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
  await expect(rows.first()).toContainText(/Free cancellation until \d+ \w{3}\s*\d+\s(days?|hours?) left/)
  await expect(rows.first()).toContainText('Booked')
  await rows.filter({ hasText: 'Train passes' }).getByRole('button', { name: /^Train passes/ }).click()
  const editor = dialog(page)
  await expect(editor.getByRole('textbox', { name: 'Vendor' })).toHaveCount(0)
  await editor.getByRole('button', { name: 'Vendor and reference' }).click()
  await expect(editor.getByRole('textbox', { name: 'Vendor' })).toBeVisible()
})

/** How far each of these ends from the left edge of the window. */
const rightEdges = async (...buttons: Locator[]) => Promise.all(buttons.map(async (b) => b.evaluate((e) => e.getBoundingClientRect().right)))

for (const width of [390, 320]) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`at ${width}px, ${colorScheme}: "New to-do" is filled and full width, and "I'll do it" ends level with it`, async ({ page, mock }) => {
      addTodo(mock, 601, 'Book the airport transfer', { who_mode: 'anyone' })
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await page.setViewportSize({ width, height: 700 })
      await signIn(page, mock, 'participant')
      await page.goto(`${T}?open=todos-all`)
      const sheet = todosSheet(page)
      const add = sheet.getByRole('button', { name: 'New to-do' })
      const take = sheet.getByRole('button', { name: "I'll do it" })
      await expect(take).toBeVisible()
      await expect
        .poll(async () => {
          const [a, b] = await rightEdges(add, take)
          return Math.abs(a - b)
        })
        .toBeLessThanOrEqual(1)
      expect((await add.boundingBox())!.width).toBeGreaterThanOrEqual(width - 41)
      const painted = await add.evaluate((e) => {
        const probe = document.body.appendChild(document.createElement('i'))
        probe.style.backgroundColor = 'var(--action)'
        const action = getComputedStyle(probe).backgroundColor
        probe.remove()
        return { button: getComputedStyle(e).backgroundColor, action }
      })
      expect(painted.button).toBe(painted.action)
      // The theme really is the one asked for: the sheet's words are light on dark, or dark on light.
      const red = await sheet.getByRole('heading', { name: 'Shared to-dos' }).evaluate((e) => Number(getComputedStyle(e).color.match(/\d+/)![0]))
      expect(red > 128).toBe(colorScheme === 'dark')
      expect(await tooSmallOrClose(sheet)).toEqual({ small: [], close: [], sideways: 0 })
    })
  }
}

test('with nothing yet, "New to-do" is still full width', async ({ page, mock }) => {
  mock.db.trip_actions = []
  mock.db.trip_checklists = []
  await signIn(page, mock)
  await page.goto(`${T}?open=todos-all`)
  const sheet = todosSheet(page)
  await expect(sheet.getByText('No shared to-dos yet.')).toBeVisible()
  expect((await sheet.getByRole('button', { name: 'New to-do' }).boundingBox())!.width).toBeGreaterThanOrEqual(page.viewportSize()!.width > 640 ? 400 : page.viewportSize()!.width - 41)
})

test('a question that waits opens alone: Back returns to the trip and a reload opens nothing', async ({ page, mock }) => {
  addTodo(mock, 602, 'Send your passport number')
  await signIn(page, mock, 'nora')
  await page.goto(T)
  await page.getByRole('button', { name: /waiting/ }).click()
  await todosSheet(page).getByRole('button', { name: /Where are we staying\?/ }).click()
  await expect(page.getByRole('dialog', { name: 'Your answers' })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(1)
  expect(page.url()).not.toContain('sheet=todos')
  await page.goBack()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp(`${ID.tripPlan}(/[a-z]+)?$`))
  // One more Back is the Today they came from, with no sheet brought back.
  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`${ID.tripPlan}$`))
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.reload()
  await expect(page.locator('#root main').getByRole('button', { name: /waiting/ })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('somebody with nothing but questions waiting finds them in the sheet', async ({ page, mock }) => {
  mock.db.trip_actions = []
  mock.db.trip_checklists = []
  await signIn(page, mock, 'nora')
  await page.goto(`${T}?open=todos-all`)
  const sheet = todosSheet(page)
  await expect(sheet.getByRole('region', { name: /After you reply/ }).getByRole('button', { name: /Where are we staying\?/ })).toBeVisible()
  await expect(sheet).not.toContainText('No shared to-dos yet.')
})

test('who is left: names for the organiser, only the count for a member, nothing before they reply', async ({ page, mock }) => {
  addTodo(mock, 602, 'Send me your passport number')
  await signIn(page, mock)
  await page.goto(`${T}?open=todos-all`)
  const row = todosSheet(page).locator('[data-row]').filter({ hasText: 'Send me your passport number' })
  await expect(row).toContainText(/Still to do: \w+, \w+ and \d+ more/)
})

for (const [who, ticked, counted] of [['participant', 0, true], ['participant', 2, true], ['nora', 2, false]] as const) {
  test(`who is left, as ${who} with ${ticked} done: ${counted ? 'the count, no names' : 'nothing said'}`, async ({ page, mock }) => {
    addTodo(mock, 602, 'Send me your passport number')
    for (const user_id of [ID.olive, ID.gina].slice(0, ticked)) mock.db.trip_action_completions.push({ action_id: uid(602), user_id, completed_at: new Date().toISOString() })
    await signIn(page, mock, who)
    await page.goto(`${T}?open=todos-all`)
    const row = todosSheet(page).locator('[data-row]').filter({ hasText: 'Send me your passport number' })
    await expect(row).toContainText('Everyone')
    await expect(row).not.toContainText('Still to do:')
    if (counted) await expect(row).toContainText(/\d+ still to do/)
    else await expect(row).not.toContainText('still to do')
  })
}

test('an archived trip has no "After you reply": the to-dos sit under their own headings, read only', async ({ page, mock }) => {
  mock.db.trips.find((t) => t.id === ID.tripPlan)!.archived_at = new Date().toISOString()
  addTodo(mock, 602, 'Send your passport number')
  await signIn(page, mock, 'nora')
  await page.goto(`${T}?open=todos-all`)
  const sheet = todosSheet(page)
  await expect(sheet.getByRole('region', { name: /^Yours/ }).getByText('Send your passport number')).toBeVisible()
  await expect(sheet).not.toContainText('After you reply')
  await expect(sheet.getByRole('checkbox')).toHaveCount(0)
})

test('Waiting on: only the overdue count is red, any to-do can be reminded about, and names say who is left', async ({ page, mock }) => {
  addTodo(mock, 602, 'Send your passport number', { due_date: day(-5) })
  addTodo(mock, 603, 'Pack the adapters')
  await signIn(page, mock)
  await page.goto(`${T}?tab=console`)
  const tools = page.getByRole('dialog', { name: 'Organiser tools' })
  const person = tools.getByRole('button', { name: /Pat Participant.*overdue/ })
  const colours = await person.evaluate((b) => {
    const red = b.querySelector('.text-meta span')!
    return { line: getComputedStyle(red.parentElement!).color, red: getComputedStyle(red).color, words: red.textContent!.replace(/\s/g, ' ') }
  })
  expect(colours.words).toBe('1 overdue')
  expect(colours.red).not.toBe(colours.line)
  // The picture is decoration beside the name: it says nothing to a screen reader.
  await expect(person.locator('span[aria-hidden="true"] > div').first()).toHaveText('P')
  await person.click()
  await tools.getByRole('button', { name: /Pack the adapters.*Send a reminder/ }).click()
  await expect(page.getByRole('dialog', { name: 'Remind Pat Participant' })).toContainText('Pack the adapters')
  await page.getByRole('dialog', { name: 'Remind Pat Participant' }).getByRole('button', { name: 'Close' }).click()
  await tools.getByRole('radio', { name: 'By item' }).or(tools.getByRole('tab', { name: 'By item' })).or(tools.getByRole('button', { name: 'By item' })).first().click()
  await expect(tools.getByRole('button', { name: /Pack the adapters/ })).toContainText(/0 of \d+ done · Still to do: \w+, \w+ and \d+ more/)
})

test('Reminder settings: the browser does not check the numbers, and a large stored one does not block a save', async ({ page, mock }) => {
  mock.db.trips.find((t) => t.id === ID.tripPlan)!.chase_settings = { enabled: true, max_reminders: 12 }
  await signIn(page, mock)
  await page.goto(`${T}?tab=console`)
  await page.getByRole('dialog', { name: 'Organiser tools' }).getByRole('button', { name: /Reminder settings/ }).click()
  const form = page.getByRole('dialog', { name: 'Reminder settings' })
  await form.getByRole('textbox', { name: /Wait before the first reminder/ }).fill('24.5')
  await form.getByRole('button', { name: 'Save settings' }).click()
  await expect(form).toHaveCount(0)
  expect(mock.writesTo('rest/trips')[0].body).toMatchObject({ chase_settings: { delay_hours: 24, max_reminders: 12 } })
})

/** The text from `from` to the end of its element: how many lines it is drawn on. */
const linesFrom = (scope: Locator, from: string) =>
  scope.evaluate((root, word) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent!.indexOf(word)
      if (at < 0) continue
      const range = document.createRange()
      range.setStart(node, at)
      range.setEnd(node, node.textContent!.length)
      return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size
    }
    return 0
  }, from)

/** What a CSS colour variable paints as on this page. */
const token = (page: Page, name: string) =>
  page.evaluate((v) => {
    const probe = document.body.appendChild(document.createElement('i'))
    probe.style.color = `var(${v})`
    const colour = getComputedStyle(probe).color
    probe.remove()
    return colour
  }, name)

/** The words of the buttons in `scope` that are painted as the filled button. */
async function filledIn(scope: Locator): Promise<string[]> {
  return scope.evaluate((root) => {
    const probe = document.body.appendChild(document.createElement('i'))
    probe.style.backgroundColor = 'var(--action)'
    const action = getComputedStyle(probe).backgroundColor
    probe.remove()
    return [...root.querySelectorAll<HTMLElement>('button, a')]
      .filter((el) => el.getClientRects().length > 0 && getComputedStyle(el).backgroundColor === action)
      .map((el) => el.innerText.trim())
  })
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`past dates before a reply, ${colorScheme}: your own say "Was due" quietly, somebody else's says it in quieter ink, not red`, async ({ page, mock }) => {
    addTodo(mock, 602, 'Send your passport number', { due_date: day(-3) })
    addTodo(mock, 604, 'Book the airport transfer', { due_date: day(-2), assigned_to: ID.pat })
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await signIn(page, mock, 'nora')
    await page.goto(`${T}?open=todos-all`)
    const sheet = todosSheet(page)
    const own = sheet.getByRole('region', { name: /After you reply/ }).locator('[data-row]').filter({ hasText: 'Send your passport number' })
    await expect(own).toContainText(/Was due \d+ \w{3}/)
    await expect(own).not.toContainText(/overdue/i)
    const others = sheet.getByRole('region', { name: /With others/ }).locator('[data-row]').filter({ hasText: 'Book the airport transfer' })
    await expect(others).toContainText(/Pat · Was due \d+ \w{3}/)
    const colourOf = (row: Locator, words: RegExp) => row.getByText(words).last().evaluate((e) => getComputedStyle(e).color)
    expect(await colourOf(others, /Was due/)).toBe(await token(page, '--text-secondary'))
    expect(await colourOf(own, /Was due/)).toBe(await token(page, '--text-muted'))
    // The same in the to-do itself.
    await others.getByRole('button').click()
    await expect(page.getByRole('dialog', { name: 'To-do', exact: true })).toContainText(/Was due \d+ \w{3}/)
  })
}

test('from 320 to 430px "Was due 5 Jan" is one line', async ({ page, mock }) => {
  addTodo(mock, 602, 'Send your passport number', { due_date: day(-3) })
  // Twelve people, two of them done: the design pictures' line, "Everyone · 2 of 12 done · Was due 5 Jan".
  for (let i = 0; i < 8; i++) {
    const id = uid(20 + i)
    mock.db.users.push({ ...mock.db.users[1], id, email: `person${i}@example.test`, full_name: `Person Number${i}`, first_name: 'Person' })
    mock.db.trip_participants.push({ ...mock.db.trip_participants[1], user_id: id })
  }
  for (const user_id of [ID.olive, ID.gina]) mock.db.trip_action_completions.push({ action_id: uid(602), user_id, completed_at: new Date().toISOString() })
  await page.setViewportSize({ width: 320, height: 640 })
  await signIn(page, mock, 'participant')
  await page.goto(`${T}?open=todos-all`)
  const row = todosSheet(page).locator('[data-row]').filter({ hasText: 'Send your passport number' })
  await expect(row).toContainText(/Was due \d+ \w{3}/)
  const wrapped: number[] = []
  for (let width = 320; width <= 430; width += 5) {
    await page.setViewportSize({ width, height: 700 })
    if ((await linesFrom(row, 'Was due')) !== 1) wrapped.push(width)
  }
  expect(wrapped).toEqual([])
})

for (const width of [390, 320]) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`Waiting on and Bookings at ${width}px, ${colorScheme}: one filled button each, with the reminders card and without`, async ({ page, mock }) => {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await page.setViewportSize({ width, height: 700 })
      await signIn(page, mock)
      await page.goto(`${T}?tab=console`)
      const tools = page.getByRole('dialog', { name: 'Organiser tools' })
      const card = tools.getByTestId('reminders-off-card')
      await expect(card).toBeVisible()
      await expect(tools.getByRole('button', { name: 'New to-do' })).toBeVisible()
      await expect.poll(() => filledIn(tools)).toEqual(['Turn on'])
      await card.getByRole('button', { name: 'Not now' }).click()
      await expect(card).toHaveCount(0)
      // "New to-do" moves up to where "Not now" was: the pointer left there would have it read in its hover colour.
      await page.mouse.move(0, 0)
      await expect.poll(() => filledIn(tools)).toEqual(['New to-do'])
      expect(await tooSmallOrClose(tools)).toEqual({ small: [], close: [], sideways: 0 })

      await tools.getByRole('tab', { name: 'Bookings' }).click()
      // The pointer is left on the tab: whatever draws under it must not be read in its hover colour.
      await page.mouse.move(0, 0)
      await expect.poll(() => filledIn(tools)).toEqual(['Add a booking'])
    })

    test(`a booking at ${width}px, ${colorScheme}: its own "Edit", and short lines of detail`, async ({ page, mock }) => {
      const booking = (n: number, title: string, extra: Record<string, unknown>) => ({
        id: uid(n), trip_id: ID.tripPlan, title, vendor: 'Hakuba Stays K.K.', confirmation_ref: 'REF-1001', booked_by: ID.olive, amount: 4960, currency: 'GBP', booking_date: day(60), end_date: null,
        status: 'paid', cancellation_deadline: null, refundable: true, notes: null, option_id: null, place_id: null, expense_id: uid(400), timeline_event_id: uid(700),
        document_url: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...extra,
      })
      mock.db.bookings.push(
        booking(801, 'Ski and boot hire for eight', {}),
        booking(802, 'Villa', { status: 'reserved', amount: 96000, currency: 'JPY', cancellation_deadline: new Date(Date.now() + 40 * 86_400_000).toISOString() }),
        booking(803, 'Snowcat tour', { status: 'cancelled' })
      )
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await page.setViewportSize({ width, height: 700 })
      await signIn(page, mock)
      await page.goto(`${T}?tab=console`)
      const tools = page.getByRole('dialog', { name: 'Organiser tools' })
      await tools.getByRole('tab', { name: 'Bookings' }).click()
      await expect.poll(() => filledIn(tools)).toEqual(['Add a booking'])
      const rows = tools.locator('[data-row]')
      await expect(rows).toHaveCount(3)
      const details = await rows.evaluateAll((list) =>
        list.map((row) => {
          const meta = row.querySelector<HTMLElement>('.text-meta')!
          return { lines: Math.round(meta.getBoundingClientRect().height / parseFloat(getComputedStyle(meta).lineHeight)), ends: meta.innerText.split('\n').filter((l) => /·\s*$/.test(l)), text: meta.innerText }
        })
      )
      expect(details.filter((d) => d.lines > (/cancel/i.test(d.text) ? 3 : 2) || d.ends.length > 0)).toEqual([])
      expect(await tooSmallOrClose(tools)).toEqual({ small: [], close: [], sideways: 0 })
      // The row and its "Edit" both open it.
      await tools.getByRole('button', { name: 'Edit Villa' }).click()
      await expect(dialog(page).getByRole('textbox', { name: /^Title|What/ }).first()).toHaveValue('Villa')
      await dialog(page).getByRole('button', { name: 'Close' }).click()
      await rows.filter({ hasText: 'Snowcat tour' }).getByRole('button', { name: /Snowcat tour.*Cancelled/ }).click()
      await expect(dialog(page).getByRole('textbox', { name: /^Title|What/ }).first()).toHaveValue('Snowcat tour')
    })
  }
}
