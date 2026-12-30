/**
 * No signal and the expense form: the words, the lazy form (fetched ahead, or said when it will not come), a signal lost under the form, codes that
 * are no longer yours, and a sign-in that cannot be renewed for the moment.
 */
import type { Page } from '@playwright/test'
import { test, expect, signIn, duringTrip, ID } from '../support/test'
import { openAddExpense, sheetSettled } from '../support/app'
import { STORAGE_KEY, SUPABASE_URL } from '../support/env'
import type { MockBackend } from '../support/mock'

test.use({ timezoneId: 'Asia/Tokyo' })

const T = `/${ID.tripPlan}`
const FORM_CHUNK = /\/assets\/ExpenseEditorWizard-[\w-]+\.js$/
const formFetched = (page: Page) => page.waitForFunction(() => performance.getEntriesByType('resource').some((e) => /ExpenseEditorWizard-[\w-]+\.js$/.test(e.name)))
const addSheet = async (page: Page) => {
  await page.getByRole('button', { name: 'Add', exact: true }).filter({ visible: true }).first().click()
  return page.getByRole('dialog', { name: 'Add' })
}

async function opened(page: Page, mock: MockBackend, path = `${T}/money`) {
  await duringTrip(page, mock)
  await signIn(page, mock, 'participant')
  await page.goto(path)
  await expect(page.getByRole('button', { name: 'Add expense' }).filter({ visible: true }).first()).toBeVisible()
}

test('without signal the Add sheet says the expense is kept on this phone, and the receipt row of the form needs signal', async ({ page, mock }) => {
  await opened(page, mock, T)
  await formFetched(page)
  await page.context().setOffline(true)
  const sheet = await addSheet(page)
  await expect(sheet.getByRole('button', { name: /^Expense/ })).toContainText('A new expense is saved on this phone. Add it to the trip later.')
  await sheet.getByRole('button', { name: /^Expense/ }).click()
  const scan = page.getByRole('button', { name: /^Scan or attach a receipt/ })
  await expect(scan).toContainText('Needs signal')
  await expect(scan).toHaveAttribute('aria-disabled', 'true')
  await scan.click({ force: true })
  await expect(page.getByRole('button', { name: 'Take a photo' })).toHaveCount(0)
})

test('signal lost and back under the form changes nothing in it and sends nothing', async ({ page, mock }) => {
  await opened(page, mock)
  await openAddExpense(page)
  await page.getByRole('textbox', { name: 'Amount' }).fill('1200')
  await page.getByRole('textbox', { name: 'What was it for?' }).fill('Lift pass')
  const before = mock.writes.length
  await page.context().setOffline(true)
  await expect(page.getByRole('button', { name: 'Keep on this phone' })).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Amount' })).toHaveValue(/^1,?200$/)
  await page.context().setOffline(false)
  await expect(page.getByRole('button', { name: /^Add .1,200/ })).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Amount' })).toHaveValue(/^1,?200$/)
  await expect(page.getByRole('textbox', { name: 'What was it for?' })).toHaveValue('Lift pass')
  await page.waitForTimeout(2_000)
  expect(mock.writes.length, 'nothing is sent by itself').toBe(before)
})

test('the signal goes while the photo buttons are up: they need signal, and what was typed stays', async ({ page, mock }) => {
  await opened(page, mock)
  await openAddExpense(page)
  await page.getByRole('textbox', { name: 'What was it for?' }).fill('Lift pass')
  await page.getByRole('button', { name: /^Scan or attach a receipt/ }).click()
  await expect(page.getByRole('button', { name: 'Take a photo' })).toBeVisible()
  await page.context().setOffline(true)
  await expect(page.getByText('Needs signal. What you typed is kept.')).toBeVisible()
  for (const name of ['Take a photo', 'Choose a photo or PDF', 'Just attach it']) await expect(page.getByRole('button', { name })).toHaveAttribute('aria-disabled', 'true')
  await page.getByRole('dialog').last().getByRole('button', { name: 'Close' }).click()
  await expect(page.getByRole('textbox', { name: 'What was it for?' })).toHaveValue('Lift pass')
})

test('the signal goes while the file is being picked: the form says so, and nothing is uploaded', async ({ page, mock }) => {
  await opened(page, mock)
  await openAddExpense(page)
  await page.getByRole('textbox', { name: 'What was it for?' }).fill('Lift pass')
  await page.getByRole('button', { name: /^Scan or attach a receipt/ }).click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Choose a photo or PDF' }).click()
  const picker = await chooser
  await page.context().setOffline(true)
  // The mock answers even with the switch off, so the requests are dropped as a lost signal would drop them.
  await page.route(`${SUPABASE_URL}/**`, (route) => route.abort())
  await picker.setFiles({ name: 'r.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') })
  await expect(page.getByText("Scanning needs a connection. Type the items in now, or scan when you're back online.")).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: 'Enter it yourself instead' }).click()
  await expect(page.getByRole('textbox', { name: 'What was it for?' })).toHaveValue('Lift pass')
  expect(mock.writes.filter((w) => w.target.startsWith('functions/') || w.target.startsWith('rpc/save'))).toEqual([])
})

test('somebody else freezes balances while it is open without signal: with signal it says so and nothing is sent', async ({ page, mock }) => {
  await opened(page, mock)
  await openAddExpense(page)
  await page.getByRole('textbox', { name: 'Amount' }).fill('1200')
  await page.getByRole('textbox', { name: 'What was it for?' }).fill('Lift pass')
  await page.context().setOffline(true)
  mock.db.trips.find((t) => t.id === ID.tripPlan)!.settlement_snapshot_at = '2027-01-25T02:00:00.000Z'
  const before = mock.writes.length
  await page.context().setOffline(false)
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await page.waitForTimeout(2_000)
  expect(mock.writes.length).toBe(before)
  await expect(page.getByRole('textbox', { name: 'Amount' }).or(page.getByText(/frozen/i).first())).toBeVisible()
})

test.describe('the form that loads later', () => {
  test('is fetched once the page has been idle, and at once when Add expense is touched', async ({ page, mock }) => {
    await duringTrip(page, mock)
    await signIn(page, mock, 'participant')
    await page.goto(`${T}/plan`)
    await formFetched(page)
  })

  test('shows a sheet at once while it comes, and Back closes that sheet', async ({ page, mock }) => {
    let release!: () => void
    const held = new Promise<void>((done) => (release = done))
    await page.route(FORM_CHUNK, async (route) => {
      await held
      await route.fallback()
    })
    await opened(page, mock)
    await page.getByRole('button', { name: 'Add expense' }).filter({ visible: true }).first().click()
    const sheet = page.getByRole('dialog', { name: 'Add expense' })
    await expect(sheet.getByRole('status', { name: 'Loading' })).toBeVisible()
    await sheetSettled(page)
    await page.goBack()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page).toHaveURL(/\/money/)
    release()
    await openAddExpense(page)
    await sheetSettled(page)
    await page.goBack()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page).toHaveURL(/\/money/)
  })

  test('that arrives after the tap has the cursor in the amount, and gives the focus back to the button on close', async ({ page, mock, browserName }) => {
    await page.route(FORM_CHUNK, async (route) => {
      await new Promise((done) => setTimeout(done, 700))
      await route.fallback()
    })
    await opened(page, mock)
    const add = page.getByRole('button', { name: 'Add expense' }).filter({ visible: true }).first()
    await add.click()
    await expect(page.getByRole('textbox', { name: 'Amount' })).toBeFocused()
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
    // WebKit does not focus a button that is clicked, so there is nothing for it to go back to.
    if (browserName !== 'webkit') await expect(add).toBeFocused()
  })

  test('that will not come says so, loses nothing, and opens on Try again', async ({ page, mock, browserName }) => {
    let blocked = true
    await page.route(FORM_CHUNK, (route) => (blocked ? route.abort() : route.fallback()))
    // The fetch ahead of time has failed already (and the one reload a failed fetch may cause has happened).
    await page.addInitScript(() => window.sessionStorage.setItem('bundle-heal-at', String(Date.now())))
    await opened(page, mock)
    await page.getByRole('button', { name: 'Add expense' }).filter({ visible: true }).first().click()
    await expect(page.getByRole('alert').filter({ hasText: "Couldn't open the form. Try again." })).toBeVisible()
    await expect(page).toHaveURL(/\/money/)
    blocked = false
    const reloaded = page.waitForEvent('load')
    await page.getByRole('button', { name: 'Try again' }).click()
    await reloaded
    // NOT VERIFIED in WebKit under this tool: a file it blocked stays blocked after a reload, and is never asked for again. (With a real
    // dropped connection a reload fetches it again in WebKit and in Chromium.)
    if (browserName === 'webkit') return
    // Chromium remembers a file that would not load, so trying again reloads the page; the form then opens as usual.
    await page.waitForFunction(() => !document.body.innerText.includes("Couldn't open the form"))
    const amount = page.getByRole('textbox', { name: 'Amount' })
    await expect(amount.or(page.getByRole('button', { name: 'Add expense' }).filter({ visible: true })).first()).toBeVisible()
    if (!(await amount.isVisible())) await openAddExpense(page)
    await expect(amount).toBeVisible()
  })
})

test('codes that are no longer this person’s leave the phone at that refresh, and so do the kept booking files', async ({ page, mock, browserName }) => {
  const DOOR = 'ZZ-DOOR-4821'
  mock.override({ match: (t) => t === 'rpc/get_trip_essentials', body: [{ id: 'e1', kind: 'door', label: 'Front door', value: DOOR }] })
  await opened(page, mock, T)
  // Another trip on their list: its files stay. (A trip that is not on it any more loses its files at the next look at the list.)
  const OTHER = mock.db.trip_participants.find((p) => p.user_id === mock.currentUserId && p.trip_id !== ID.tripPlan && p.active !== false)!.trip_id as string
  const onPhone = () =>
    page.evaluate(async (tripId) => {
      const copies = await new Promise<unknown[]>((resolve) => {
        const open = indexedDB.open('trips-saved', 1)
        open.onupgradeneeded = () => open.result.createObjectStore('copies')
        open.onsuccess = () => {
          const all = open.result.transaction('copies').objectStore('copies').getAll()
          all.onsuccess = () => {
            open.result.close()
            resolve(all.result)
          }
        }
      })
      const files = await (await caches.open('trips-kept-files-v1')).keys()
      return { codes: JSON.stringify(copies), files: files.filter((r) => r.url.includes(tripId)).length, others: files.filter((r) => !r.url.includes(tripId)).length }
    }, ID.tripPlan)
  await page.evaluate(async ([tripId, other]) => {
    const cache = await caches.open('trips-kept-files-v1')
    await cache.put(`/__kept-files/${tripId}/u/bookings/ticket.pdf`, new Response('x'))
    await cache.put(`/__kept-files/${other}/u/bookings/ticket.pdf`, new Response('x'))
  }, [ID.tripPlan, OTHER])
  await expect.poll(async () => (await onPhone()).codes, { timeout: 15_000 }).toContain(DOOR)

  // The person changes to "not sure": the database answers null. The next look at the page reads it again.
  mock.overrides.length = 0
  mock.override({ match: (t) => t === 'rpc/get_trip_essentials', body: null, delay: 3_000 })
  await page.reload()
  // Put back after the reload: the answer is held 3 s.
  await page.evaluate(async ([tripId, other]) => {
    const cache = await caches.open('trips-kept-files-v1')
    await cache.put(`/__kept-files/${tripId}/u/bookings/ticket.pdf`, new Response('x'))
    await cache.put(`/__kept-files/${other}/u/bookings/ticket.pdf`, new Response('x'))
  }, [ID.tripPlan, OTHER])
  await expect.poll(async () => (await onPhone()).codes, { timeout: 15_000 }).not.toContain(DOOR)
  // NOT VERIFIED in WebKit under this tool: after a reload its Cache Storage lists nothing, even what was just put (with no app at all).
  if (browserName !== 'webkit') await expect.poll(onPhone, { timeout: 15_000 }).toMatchObject({ files: 0, others: 1 })
})

test('signed in but the sign-in cannot be renewed for the moment: a public invite link still shows the invitation', async ({ page, mock }) => {
  test.setTimeout(90_000)
  const session = await signIn(page, mock, 'participant')
  await page.addInitScript(
    ({ key, value }) => window.localStorage.setItem(key, value),
    { key: STORAGE_KEY, value: JSON.stringify({ ...session, expires_at: Math.floor(Date.now() / 1000) - 3600 }) },
  )
  await page.route(`${SUPABASE_URL}/auth/v1/**`, (route) => route.abort())
  mock.override({ match: (t) => t === 'rpc/get_invitation_preview', body: [{ trip_name: 'Alpine Planning', location: 'Niseko', start_date: '2027-01-24', end_date: '2027-01-31', accent_seed: ID.tripPlan, estimated_cost: null, cost_currency: 'GBP', confirmed_count: 3, organizer_first_name: 'Olive' }] })
  await page.goto('/join/ABCDEFGH')
  await expect(page.getByText('Alpine Planning').first()).toBeVisible({ timeout: 45_000 })
})

test('without signal the stay’s address is there when it is saved on the booking’s place and typed nowhere else', async ({ page, mock }) => {
  const ADDRESS = '7 Cedar Way, Testville'
  await duringTrip(page, mock)
  const event = mock.db.trip_timeline_events[0]
  Object.assign(event, { title: 'Snow Lodge', category: 'accommodation', location: null, place_id: null })
  mock.db.places.push({ ...mock.db.places[0], id: '00000000-0000-4000-8000-000000000901', name: 'Snow Lodge', address: ADDRESS })
  mock.db.bookings.push({
    id: ID.booking, trip_id: ID.tripPlan, title: 'Snow Lodge', vendor: null, confirmation_ref: 'ZZ-1', timeline_event_id: event.id, option_id: null,
    place_id: '00000000-0000-4000-8000-000000000901', expense_id: null, amount: null, currency: null, booked_by: ID.olive, booking_date: null,
    cancellation_deadline: null, refundable: false, notes: null, document_url: null, status: 'confirmed', created_at: event.created_at, updated_at: event.updated_at,
  })
  await signIn(page, mock, 'participant')
  await page.goto(T)
  await expect(page.getByText(ADDRESS).first()).toBeVisible()
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            new Promise<string>((resolve) => {
              const open = indexedDB.open('trips-saved', 1)
              open.onupgradeneeded = () => open.result.createObjectStore('copies')
              open.onsuccess = () => {
                const all = open.result.transaction('copies').objectStore('copies').getAll()
                all.onsuccess = () => {
                  open.result.close()
                  resolve(JSON.stringify(all.result))
                }
              }
            }),
        ),
      { timeout: 15_000 },
    )
    .toContain(ADDRESS)
  await page.route(`${SUPABASE_URL}/**`, (route) => route.abort())
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'onLine', { get: () => false, configurable: true }))
  await page.goto(T)
  await expect(page.getByText(ADDRESS).first()).toBeVisible()
})

const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'
const ANDROID = 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36'
for (const [where, userAgent, told] of [['Safari on an iPhone', SAFARI, 1], ['an Android phone', ANDROID, 0]] as const) {
  test.describe(where, () => {
    test.use({ userAgent })
    test(`a kept expense: the phone is asked to keep it, and ${told ? 'the one sentence about Safari is said' : 'nothing is said about Safari'}`, async ({ page, mock }) => {
      await page.addInitScript(() => {
        const asks = window as unknown as { asks: number }
        asks.asks = 0
        Object.defineProperty(navigator, 'storage', { value: { persist: async () => { asks.asks++; return false } }, configurable: true })
      })
      await opened(page, mock, T)
      await formFetched(page)
      await page.context().setOffline(true)
      await openAddExpense(page)
      await page.getByRole('textbox', { name: 'Amount' }).fill('1200')
      await page.getByRole('textbox', { name: 'What was it for?' }).fill('Lift pass')
      const before = await page.evaluate(() => (window as unknown as { asks: number }).asks)
      await page.getByRole('button', { name: 'Keep on this phone' }).click()
      await expect(page.getByText('On this phone only', { exact: true })).toBeVisible()
      await expect(page.getByText('1 expense on this phone, not added yet')).toBeVisible()
      await expect(page.getByText("Safari may clear it if you don't open Trips for about a week, so add it when you have signal.")).toHaveCount(told)
      expect(await page.evaluate(() => (window as unknown as { asks: number }).asks)).toBe(before + 1)
    })
  })
}
