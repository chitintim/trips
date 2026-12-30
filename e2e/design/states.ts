/* eslint-disable @typescript-eslint/no-explicit-any -- loosely typed test data */
/** How to get to each entry of wanted.ts: what the data is made to be, and the taps. Keyed by the entry's id. */
import type { Page } from '@playwright/test'
import { SUPABASE_URL, STORAGE_KEY } from '../support/env'
import { sessionFor } from '../support/mock'
import { RECEIPT_PNG, type MockBackend, type Override } from '../support/mock'
import type { Db, Row } from '../support/fixtures'
import { expect } from '../support/test'
import { D, P, addOpenTrip, at } from '../support/fixtures/design/db'
import type { Ctx, Screen } from './screens'
import { WANTED, numberOf } from './wanted'
import { SHOWN } from './shows'
import { addByHand, addSlot, button, choice, dialog, editExpense, idle, openDays, openExpense, openMenu, payHandles, planLens, profile, scanned, settleUp, sheet, tap } from './steps'

type Step = Pick<Screen, 'before' | 'act'>

/* ------------------------------------------------------------------ data */

const first = (mock: MockBackend, o: Override) => void mock.overrides.unshift(o)
const reply = (mock: MockBackend, target: string, body: unknown, status?: number) => first(mock, { match: (t) => t === target, body, status })
const japow = (db: Db) => db.trips.find((t) => t.id === D.japow)! as Row
const dolomites = (db: Db) => db.trips.find((t) => t.id === D.dolomites)! as Row
const tp = (db: Db, user: string, patch: Row, trip: string = D.japow) => Object.assign(db.trip_participants.find((p) => p.trip_id === trip && p.user_id === user)!, patch)
const who = (db: Db, id: string) => db.users.find((u) => u.id === id)!
const goggles = (db: Db) => db.expenses.find((e) => e.description === 'Goggles bulk order')!
const uid = (n: number) => `00000000-0000-4000-8000-0000000c${String(n).padStart(4, '0')}`
const link = (db: Db) =>
  db.invitations.push({ id: 'inv-1', trip_id: D.japow, code: 'LIVECODE', created_by: P.olivia, created_by_name: 'Olivia Harrington', created_at: at(-1), expires_at: at(14), max_uses: 30, current_uses: 0, revoked_at: null, multi_use: true, state: 'live' })

const CODES = [
  { id: uid(1), kind: 'door', label: 'Front door', value: '4471#' },
  { id: uid(2), kind: 'wifi', label: 'Wi-Fi', value: 'sakura2027' },
]
const TEN_CODES = [...CODES, ...Array.from({ length: 8 }, (_, i) => ({ id: uid(10 + i), kind: 'other', label: `Locker ${i + 1}`, value: `L-${200 + i}` }))]
const codes = (mock: MockBackend, items: unknown = CODES) => reply(mock, 'rpc/get_trip_essentials', items)
const groupMessagesOn = (mock: MockBackend) => {
  reply(mock, 'rpc/group_updates_go_out', true)
  reply(mock, 'rest/trip_updates', [])
}
const replyFor = (db: Db) => {
  for (const p of db.trip_participants) Object.assign(p, { reply_set_by: null, reply_set_at: null })
}

/** Priya owes Olivia £100.00 for one chalet deposit, and nothing else has happened. */
function simpleMoney(db: Db, debtors: string[] = [P.priya]) {
  const expense = db.expenses.find((e) => e.id === D.expVilla)!
  const total = 100 * (debtors.length + 1)
  db.expenses = [...db.expenses.filter((e) => e.trip_id !== D.japow), Object.assign(expense, { paid_by: P.olivia, amount: total, base_currency_amount: total, description: 'Chalet deposit', receipt_url: null })]
  db.expense_splits = [...db.expense_splits.filter((s) => db.expenses.some((e) => e.id === s.expense_id && e.trip_id !== D.japow)), ...[P.olivia, ...debtors].map((user_id, i) => ({ id: `split-${i}`, expense_id: expense.id, user_id, amount: 100, base_currency_amount: 100, percentage: null, shares: null, split_type: 'equal', created_at: at(-2) }))]
  db.expense_line_items = []
  db.expense_item_claims = []
  db.expense_allocation_links = []
  db.settlement_carryovers = []
  db.settlements = db.settlements.filter((s) => s.trip_id !== D.japow)
  db.bookings = db.bookings.map((b) => ({ ...b, expense_id: null }))
}
const payment = (id: string, from: string, to: string, amount: number, status = 'marked_paid'): Row => ({
  id, trip_id: D.japow, from_user_id: from, to_user_id: to, amount, currency: 'GBP', status, notes: null, payment_method: 'bank', recorded_adhoc: true,
  receipt_disputed_at: null, last_retracted_at: null, settled_at: at(-0.1), created_at: at(-0.1), created_by: from,
})
const HARD: Record<string, (db: Db) => void> = {
  reverse: (db) => db.settlements.push(payment('w-reverse', P.olivia, P.priya, 40)),
  'too-much': (db) => db.settlements.push(payment('w-much', P.priya, P.olivia, 150)),
  'look-alike': (db) => db.settlements.push(payment('w-one', P.priya, P.olivia, 30), payment('w-two', P.priya, P.olivia, 30)),
  three: (db) => db.settlements.push(payment('w-one', P.priya, P.olivia, 30), payment('w-two', P.priya, P.olivia, 30), payment('w-third', P.priya, P.olivia, 30)),
  waiting: (db) => db.settlements.push(payment('w-part', P.priya, P.olivia, 40)),
}
/** Marcus owes Priya £60 and Priya owes Olivia £100: "fewest payments" and "everyone pays back" give different lists. */
function chain(db: Db) {
  simpleMoney(db)
  const base = db.expenses.find((e) => e.id === D.expVilla)!
  db.expenses.push({ ...base, id: uid(20), paid_by: P.priya, amount: 60, base_currency_amount: 60, description: 'Lift passes' })
  db.expense_splits.push({ ...db.expense_splits.find((s) => s.id === 'split-0')!, id: 'split-chain', expense_id: uid(20), user_id: P.marcus, amount: 60, base_currency_amount: 60 })
}
/** The database's freeze, as far as the app reads it back. */
function answerFreeze(mock: MockBackend, after?: (db: Db) => void) {
  first(mock, {
    match: (t, _m, body) => {
      if (t !== 'rpc/freeze_settlements') return false
      const list = (body as any).p_suggestions as Array<{ from: string; to: string; amount: number }>
      Object.assign(japow(mock.db), { settlement_snapshot: (body as any).p_snapshot, settlement_snapshot_at: at(0), settlement_snapshot_by: P.olivia })
      list.forEach((s, i) => mock.db.settlements.push({ ...payment(`frozen-${i}`, s.from, s.to, s.amount, 'suggested'), recorded_adhoc: false }))
      after?.(mock.db)
      return true
    },
    body: { inserted: 2, deleted_suggested: 0, skipped_duplicates: 0 },
  })
}

/* ------------------------------------------------------------------ taps */

const field = (c: Ctx, name: string | RegExp) => dialog(c.page).getByRole('textbox', { name })
const amount = (c: Ctx) => field(c, 'Amount')
const title = (c: Ctx) => field(c, 'What was it for?')
const submit = (c: Ctx) => dialog(c.page).locator('button[type="submit"]')
const offline = async (c: Ctx) => {
  c.steps.push('lose the signal')
  await c.page.context().setOffline(true)
}
const online = (c: Ctx) => c.page.context().setOffline(false)
const see = async (c: Ctx, text: string | RegExp) => expect(c.page.getByText(text).filter({ visible: true }).first()).toBeVisible({ timeout: 15_000 })
const into = async (c: Ctx, text: string | RegExp) => {
  await see(c, text)
  await c.page.getByText(text).filter({ visible: true }).first().evaluate((el) => el.scrollIntoView({ block: 'center' }))
}
const intoRegion = async (c: Ctx, name: string | RegExp) => {
  const r = c.page.getByRole('region', { name })
  await expect(r).toBeVisible({ timeout: 15_000 })
  await r.evaluate((el) => el.scrollIntoView({ block: 'center' }))
}
const person = async (c: Ctx, name: string) => {
  await tap(c, `${name}'s row`, c.page.getByTestId('person-row').filter({ hasText: name }))
  await sheet(c)
}
const open = async (c: Ctx, name: string | RegExp, scope: 'page' | 'sheet' = 'page') => {
  await tap(c, String(name), button(scope === 'page' ? c.page : dialog(c.page), name))
  await sheet(c)
}
const press = (c: Ctx, name: string | RegExp) => tap(c, String(name), button(dialog(c.page), name))
const onPage = (c: Ctx, name: string | RegExp) => tap(c, String(name), button(c.page, name))
const wake = (page: Page) =>
  page.evaluate(() => {
    window.dispatchEvent(new Event('offline'))
    window.dispatchEvent(new Event('online'))
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
  })
const fetched = (c: Ctx, chunk: string) => c.page.waitForFunction((name) => performance.getEntriesByType('resource').some((e) => e.name.includes(`/${name}-`)), chunk)

const add = addByHand
/** "Add expense" with the signal lost: the form's file is here already, so it still opens. */
async function addOffline(c: Ctx) {
  await fetched(c, 'ExpenseEditorWizard')
  await offline(c)
  await addByHand(c)
}
/** Types an expense with no signal and keeps it on the phone. The signal comes back. */
async function keep(c: Ctx, what: string, much: string) {
  await fetched(c, 'ExpenseEditorWizard')
  await c.page.context().setOffline(true)
  await addByHand(c)
  await amount(c).fill(much)
  await title(c).fill(what)
  await press(c, 'Keep on this phone')
  await expect(c.page.getByRole('dialog')).toHaveCount(0)
  await online(c)
  c.steps.push(`keep "${what}" on the phone with no signal`)
}
const chooseYen = async (c: Ctx) => {
  await dialog(c.page).getByRole('button', { name: 'Currency: GBP' }).click()
  await c.page.getByRole('button', { name: 'JPY', exact: true }).click()
}
const openSplit = (c: Ctx) => tap(c, 'the split line', button(dialog(c.page), /^Split\b/))
const scanButton = async (c: Ctx) => tap(c, 'Scan or attach a receipt', button(c.page, /Scan or attach a receipt/))
async function choosePhoto(c: Ctx) {
  const chooser = c.page.waitForEvent('filechooser')
  await tap(c, 'Choose a photo or PDF', button(c.page, 'Choose a photo or PDF'))
  return chooser
}
const PHOTO = { name: 'receipt.png', mimeType: 'image/png', buffer: RECEIPT_PNG }

/** What the saved copy on the phone holds. */
const savedTrips = () =>
  new Promise<string[]>((resolve) => {
    const o = indexedDB.open('trips-saved', 1)
    o.onupgradeneeded = () => o.result.createObjectStore('copies')
    o.onsuccess = () => {
      const all = o.result.transaction('copies').objectStore('copies').getAll()
      all.onsuccess = () => {
        o.result.close()
        resolve(all.result.map((r: { tripId: string }) => r.tripId))
      }
    }
  })
/** Waits for the copy of the trip (and of Your trips), then opens the page again with no server. */
async function reopen(c: Ctx, { sayOffline = true, clockOn, listOnly = false }: { sayOffline?: boolean; clockOn?: string; listOnly?: boolean } = {}) {
  if (!listOnly) await expect.poll(() => c.page.evaluate(savedTrips), { timeout: 30_000 }).toContain(D.japow)
  await expect.poll(() => c.page.evaluate(savedTrips), { timeout: 30_000 }).toContain('')
  await c.page.route(`${SUPABASE_URL}/**`, (route) => route.abort())
  if (sayOffline) await c.page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'onLine', { get: () => false, configurable: true }))
  if (clockOn) await c.page.addInitScript((m) => {
    const Real = Date
    class Later extends Real {
      constructor(...args: unknown[]) {
        super(...((args.length ? args : [m]) as ConstructorParameters<DateConstructor>))
      }
      static now() {
        return m
      }
    }
    window.Date = Later as DateConstructor
  }, Date.parse(clockOn))
  c.steps.push(`open it again with ${sayOffline ? 'no signal' : 'the server unreachable'}`)
  await c.page.reload()
}
/** Today's picture has been kept; then it is two days old and the app is opened again. */
async function comeBack(c: Ctx, change: (db: Db) => void) {
  await expect(c.page.getByTestId('cost-figure')).toBeVisible({ timeout: 15_000 })
  await expect.poll(() => c.page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('trips.seen.')).length)).toBeGreaterThan(0)
  await idle(c.page)
  change(c.mock.db)
  await c.page.evaluate(() => {
    const set = Storage.prototype.setItem
    for (const k of Object.keys(localStorage).filter((k) => k.startsWith('trips.seen.'))) set.call(localStorage, k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k)!), at: Date.now() - 2 * 86400000 }))
    Storage.prototype.setItem = function (k: string, v: string) {
      if (!k.startsWith('trips.seen.')) set.call(this, k, v)
    }
  })
  c.steps.push('come back two days later, after somebody else changed it')
  await c.page.reload()
  await idle(c.page)
}
const events = (n: number) => (db: Db) => {
  const base = db.trip_timeline_events.find((e) => e.trip_id === D.japow && e.title === 'Onsen')!
  for (let i = 0; i < n; i++) db.trip_timeline_events.push({ ...base, id: uid(100 + i), title: `New thing number ${i + 1}`, event_date: '2027-01-28', created_at: at(0), updated_at: at(0) })
}
const moveDinner = (db: Db) => Object.assign(db.trip_timeline_events.find((e) => e.title === 'Welcome dinner')!, { start_time: '20:00:00', updated_at: at(0) })

const travel = (db: Db, user: string, date: string, time: string, extra: Row = {}) =>
  db.trip_timeline_events.push({ ...db.trip_timeline_events[0], id: uid(200 + db.trip_timeline_events.length), trip_id: D.japow, title: 'Arrives', category: 'flight', event_date: date, start_time: time, end_time: null, place_id: null, source_option_id: null, participant_ids: [user], created_by: user, metadata: { travel_details: true, direction: 'arrival', airport_code: 'NRT', ...extra } })

/** Search, from the trip menu. */
async function search(c: Ctx, query: string) {
  await openMenu(c, /^Search this trip/)
  await sheet(c)
  if (query) {
    c.steps.push(`type ${query}`)
    await dialog(c.page).getByRole('searchbox').fill(query)
  }
}
const at320 = async (c: Ctx, percent: number) => {
  c.steps.push(`320 wide, text ${percent}%`)
  await c.page.setViewportSize({ width: 320, height: 844 })
  await c.page.addStyleTag({ content: `html{font-size:${percent}% !important}` })
  await c.page.waitForTimeout(400)
}
const archived = (db: Db) => void (japow(db).archived_at = at(-1))
const noTodos = (db: Db) => {
  db.trip_actions = []
  db.trip_action_completions = []
  db.trip_checklists = []
  for (const s of db.planning_sections) s.status = 'completed'
}
const stay = (db: Db) => db.trip_timeline_events.find((e) => e.title === 'Check in at Villa Shirakaba')!
const startNewTrip = async (c: Ctx) => {
  await onPage(c, 'New trip')
  await sheet(c)
  const d = dialog(c.page)
  await d.getByLabel(/^Trip name/).fill('Japow 2028')
  await d.getByLabel(/^Location/).fill('Niseko')
  await press(c, 'Next')
  await d.getByLabel(/^Start date/).fill('2027-03-20')
  await d.getByLabel(/^End date/).fill('2027-03-27')
  await press(c, 'Next')
}
const editDates = async (c: Ctx) => {
  await openMenu(c, 'Edit trip')
  await sheet(c)
  await dialog(c.page).getByLabel(/^Start date/).fill('2027-02-07')
  await dialog(c.page).getByLabel(/^End date/).fill('2027-02-14')
}
const moveTrip = async (c: Ctx) => {
  await editDates(c)
  await press(c, 'Save changes')
  await see(c, 'Keep the old dates')
  await idle(c.page)
}
const moveAndTell = async (c: Ctx) => {
  await moveTrip(c)
  await press(c, 'Move the trip')
  await expect(c.page.getByRole('dialog', { name: 'Tell the group' })).toBeVisible()
  await idle(c.page)
}
const postNote = async (c: Ctx, text: string, send = true) => {
  await tap(c, 'Add', addSlot(c.page))
  await tap(c, 'Note', button(dialog(c.page), /^Note/))
  await c.page.getByRole('textbox', { name: 'Message' }).fill(text)
  if (send) await submit(c).click()
}
const console_ = sheet
const consoleView = async (c: Ctx, name: RegExp) => {
  await sheet(c)
  await tap(c, String(name), choice(dialog(c.page), name).or(dialog(c.page).getByRole('radio', { name })).or(button(dialog(c.page), name)))
  await idle(c.page)
}
const openOnConsole = async (c: Ctx, name: string) => {
  await console_(c)
  await tap(c, `${name}'s row`, button(dialog(c.page), new RegExp(`^${name}`)))
}
const remind = async (c: Ctx, name: string) => {
  await openOnConsole(c, name)
  await press(c, 'Send a reminder')
  await expect(c.page.getByRole('dialog', { name: /^Remind/ })).toBeVisible()
  await idle(c.page)
}
const shareSheet = (c: Ctx) =>
  c.page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: async () => undefined })
  })
const replies = async (c: Ctx) => {
  await onPage(c, /^Replies and places/)
  await sheet(c)
}
const more = async (c: Ctx) => {
  await replies(c)
  await tap(c, 'More', button(dialog(c.page), /^More/))
}
const rsvp = async (c: Ctx, name: RegExp) => {
  await sheet(c)
  await press(c, name)
}
const freezeStep = async (c: Ctx) => {
  await settleUp(c)
  await press(c, 'Freeze balances')
  await expect(c.page.getByRole('dialog', { name: 'Freeze balances?' })).toBeVisible()
  await idle(c.page)
}
const essentialsCard = (c: Ctx) => intoRegion(c, 'Good to have')
const codesSheet = async (c: Ctx) => {
  await tap(c, 'Add door codes and Wi-Fi', button(c.page, /Add door codes and Wi-Fi/))
  await sheet(c)
}
const claimTap = async (c: Ctx, item: RegExp) => {
  await tap(c, String(item), c.page.getByRole('button', { name: item }).or(c.page.getByRole('checkbox', { name: item })))
}
const hard = (id: string): Step => {
  const [, state, place] = /^hard-(reverse|too-much|look-alike)-(money|sum|settle-up|today|statement)-/.exec(id)!
  return {
    before: ({ mock }) => {
      simpleMoney(mock.db)
      HARD[state](mock.db)
    },
    act: async (c) => {
      if (place === 'sum') await open(c, /How this adds up/)
      if (place === 'settle-up') await settleUp(c)
      if (place === 'statement') {
        await settleUp(c)
        await open(c, 'My statement')
      }
    },
  }
}

/* ------------------------------------------------------------------ the states */

/** A place held for Tom is a place that is free: the offer screens have one more place than the eight who are going. */
const offered = (mock: MockBackend) => void (japow(mock.db).capacity_limit = 9, tp(mock.db, P.tom, { waitlist_offer_expires_at: at(1.5) }))

/** An organiser's message of more than 500 characters, each sentence said once. */
const LONG_MESSAGE =
  "**Villa sleeps eight.** Flights are your own, and most of us land at Narita on the Sunday morning. We share the coach up to Hakuba, lift passes and most dinners, and settle up at the end. Ski and boot hire is booked for the Monday, so send me your height and shoe size before Christmas. The villa has one shared bathroom upstairs and a drying room for wet kit. Bring travel insurance that covers skiing off the marked runs if you want to join the guided day. If you can only do part of the week, say so and we will work out a fair share."

const STEPS: Record<string, Step> = {
  'stand-offer-live': { before: ({ mock }) => offered(mock) },
  'today-add-expense-no-signal': { act: async (c) => { await see(c, /You owe/); await offline(c); await into(c, 'A new expense is saved on this phone. Add it to the trip later.') } },
  'profile-emails-from-link': { act: sheet },
  'organise-emails-group-message': {
    before: ({ mock }) => void mock.db.notifications.push({ ...mock.db.notifications[0], id: uid(30), kind: 'group_update', dedupe_key: 'gu', sent_at: at(-0.01), channel: 'email', status: 'sent', detail: null }),
    act: (c) => consoleView(c, /Emails/),
  },
  'today-activity-put-down-as-going': {
    before: ({ mock }) => void mock.db.activity_feed.push({ id: uid(31), trip_id: D.japow, actor: P.olivia, verb: 'rsvp_changed', entity: { type: 'participant', id: P.nora, label: 'confirmed' }, metadata: { for: P.nora }, created_at: at(-0.001) }),
    act: async (c) => { await onPage(c, 'Recent activity'); await into(c, /put Nora down as going/) },
  },
  'people-invite-message': { act: (c) => onPage(c, /^Invite someone/) },

  'offline-saved-trip': { act: async (c) => { await see(c, 'Onsen'); await reopen(c, { clockOn: A_MINUTE_ON }); await see(c, /saved copy/) } },
  'offline-saved-plan': { act: async (c) => { await see(c, 'Onsen'); await reopen(c, { clockOn: A_MINUTE_ON }); await see(c, /saved copy/) } },
  'offline-saved-money': { act: async (c) => { await see(c, /You owe/); await reopen(c, { clockOn: A_MINUTE_ON }); await see(c, /saved copy/) } },
  'offline-saved-another-day': { act: async (c) => { await see(c, 'Onsen'); await reopen(c, { clockOn: '2027-01-26T14:00:00.000Z' }); await see(c, /saved copy/) } },
  'offline-saved-your-trips': { act: async (c) => { await see(c, 'Your trips'); await reopen(c, { listOnly: true, clockOn: A_MINUTE_ON }); await see(c, /saved copy/) } },
  'offline-server-unreachable': { act: async (c) => { await see(c, 'Onsen'); await reopen(c, { sayOffline: false }); await see(c, /Getting the latest/) } },
  'offline-page-already-open': { act: async (c) => { await see(c, 'Onsen'); await offline(c); await see(c, /No signal/) } },
  'offline-trip-not-saved': {
    before: ({ mock }) => void mock,
    act: async (c) => {
      await c.page.route(`${SUPABASE_URL}/**`, (route) => route.abort())
      await c.page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'onLine', { get: () => false, configurable: true }))
      await c.page.goto(`/${D.dolomites}`)
      await see(c, "This trip isn't saved on this phone.")
    },
  },
  'sign-in-signed-out-offline': {
    act: async (c) => {
      await profile(c)
      await c.page.route(`${SUPABASE_URL}/**`, (route) => route.abort())
      await onPage(c, 'Sign out')
      await tap(c, 'Sign out, to confirm', button(c.page.getByRole('dialog', { name: 'Sign out?' }), 'Sign out'))
      await see(c, "You're signed out on this phone.")
    },
  },
  'sign-in-ended': {
    act: async (c) => {
      await see(c, /Japow/)
      await idle(c.page)
      // Something typed: with nothing to lose the app goes to the sign-in page instead of keeping the screen.
      await postNote(c, 'Bring cash for the small places.', false)
      c.steps.push('the sign-in expires and cannot be renewed')
      const token = await c.page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).access_token as string, STORAGE_KEY)
      c.mock.expiredTokens.add(token)
      reply(c.mock, 'auth/v1/token', { code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token: Refresh Token Not Found' }, 400)
      await wake(c.page)
      await see(c, /Your sign-in has ended/)
    },
  },
  'loading-before-the-code': { before: async ({ page }) => { await page.route('**/assets/*.js', (route) => route.fulfill({ status: 200, contentType: 'application/javascript', body: '' })) } },

  'dashboard-admin-green-no-trips': {
    before: ({ mock }) => {
      reply(mock, 'rpc/my_dashboard', [])
      reply(mock, 'rpc/admin_health', { generated_at: at(0), checks: [{ key: 'a', title: 'A', status: 'green', summary: 'ok', todo: '', details: {} }] })
    },
  },
  'dashboard-things-waiting': { before: ({ mock }) => dash(mock, { attention: 5, attention_items: [{ kind: 'todos', n: 2 }, { kind: 'pay', n: 1 }, { kind: 'offer', n: 1 }, { kind: 'questions', n: 3 }, { kind: 'receipts', n: 1 }] }) },
  'dashboard-dates-not-decided': { before: ({ mock }) => void (japow(mock.db).chase_settings = { dates_pending: true, dates_section_id: D.qPass }, dash(mock, {})) },
  'dashboard-kept-expense': {
    act: async (c) => {
      await c.page.goto(`/${D.japow}/money`)
      await keep(c, 'Ramen', '48')
      await c.page.goto('/')
      await into(c, /not added yet/)
    },
  },
  'join-places-reply-by-message': { before: ({ mock }) => preview(mock, { capacity: 8, places_left: 2, is_full: false, reply_by: '2027-01-13', organizer_message: LONG_MESSAGE }) },
  'join-full': { before: ({ mock }) => preview(mock, { capacity: 8, places_left: 0, is_full: true, reply_by: '2027-01-13' }) },
  'sign-up-code-ok': { before: ({ mock }) => signup(mock) },
  'sign-up-more-choices': { before: ({ mock }) => signup(mock), act: async (c) => { await onPage(c, 'More choices'); await into(c, /^Password/) } },
  'sign-up-code-expired': { before: ({ mock }) => signup(mock, { status: 'error', code: 'expired' }) },
  'sign-up-code-sent': {
    before: ({ mock }) => signup(mock),
    act: async (c) => {
      await c.page.getByLabel(/^Email/).fill('priya@example.test')
      await c.page.getByLabel(/^First name/).fill('Priya')
      await c.page.getByLabel(/^Last name/).fill('Sample')
      await onPage(c, 'Send my code')
      await see(c, 'Sent to priya@example.test.')
    },
  },

  'plan-200-percent-text-320': { act: (c) => at320(c, 200) },
  'today-150-percent-text-320': { act: (c) => at320(c, 150) },
  'today-200-percent-text-320': { act: (c) => at320(c, 200) },
  'menu-organiser-groups': { act: (c) => openMenu(c) },
  'menu-archived': { before: ({ mock }) => archived(mock.db), act: (c) => openMenu(c) },
  'today-desktop-sidebar': {},
  'search-opened-lately': {
    act: async (c) => {
      await search(c, 'villa')
      await tap(c, 'the first result', dialog(c.page).locator('[data-row] button').first())
      await idle(c.page)
      await c.page.goto(`/${D.japow}`)
      await search(c, '')
      await see(c, 'Opened lately')
    },
  },
  'search-booking-reference': { before: ({ mock }) => void Object.assign(mock.db.bookings.find((b) => b.confirmation_ref === 'REF-1003')!, { timeline_event_id: null, option_id: null }), act: (c) => search(c, 'ref-1003') },
  'search-forty-results': { before: ({ mock }) => { const one = mock.db.expenses.find((e) => e.trip_id === D.japow)!; for (let i = 0; i < 40; i++) mock.db.expenses.push({ ...one, id: uid(300 + i), description: `Ramen number ${i}`, client_id: null }) }, act: async (c) => { await search(c, 'ramen'); await into(c, /Show all/) } },
  'search-nothing': { act: (c) => search(c, 'xyz') },
  'search-no-signal': {
    act: async (c) => {
      await see(c, /Japow/)
      await search(c, 'dinner')
      await press(c, 'Close')
      await expect(c.page.getByRole('dialog')).toHaveCount(0)
      await idle(c.page)
      await offline(c)
      await search(c, 'dinner')
    },
  },
  'add-sheet-no-signal': { act: async (c) => { await fetched(c, 'ExpenseEditorWizard'); await offline(c); await tap(c, 'Add', addSlot(c.page)); await expect(dialog(c.page)).toBeVisible() } },
  'skip-link-focused': { act: async (c) => { await see(c, /Japow/); c.steps.push('Tab'); await c.page.getByRole('link', { name: 'Skip to the content' }).focus() } },
  'archive-money-owed': { act: async (c) => { await openMenu(c, 'Archive trip'); await sheet(c) } },
  'archive-somebody-else-did': {
    act: async (c) => {
      await openMenu(c, 'Archive trip')
      await sheet(c)
      archived(c.mock.db)
      await wake(c.page)
      await see(c, /Somebody did it just before you/)
    },
  },

  'money-sum-organiser': { act: (c) => open(c, /How this adds up/) },
  'money-sum-participant': { act: (c) => open(c, /How this adds up/) },
  'money-person-ledger-waiting': { act: async (c) => { await open(c, /How this adds up/); await press(c, /Between you and each person/); await press(c, /Jun Tanaka/); await into(c, /not confirmed yet/) } },
  'money-read-plain': { act: (c) => openExpense(c, 'Goggles bulk order') },
  'money-read-foreign': { act: (c) => openExpense(c, 'Ramen crawl booking fee') },
  'money-read-itemised': { act: sheet },
  'money-read-deleted': { act: async (c) => see(c, "That expense isn't there any more.") },
  'money-something-wrong': { act: async (c) => { await openExpense(c, 'Goggles bulk order'); await open(c, 'Something wrong?', 'sheet') } },
  'money-search-no-match': { act: async (c) => { await openDays(c); await c.page.getByRole('searchbox').or(c.page.getByRole('textbox', { name: /Find an expense/ })).first().fill('zzz'); await into(c, 'No expense matches that.') } },
  'money-carried-over': {
    before: ({ mock }) => void (mock.db.settlement_carryovers = [{ id: uid(40), trip_id: D.japow, source_trip_id: D.dolomites, from_user_id: P.priya, to_user_id: P.olivia, amount: 25, currency: 'GBP', created_by: P.olivia, created_at: at(-2) }]),
    act: async (c) => into(c, /Dolomites 2026|carried/i),
  },

  'settle-why-this-person': { before: ({ mock }) => why(mock.db), act: async (c) => { await settleUp(c); await into(c, "What you'd pay person by person") } },
  'settle-why-open': { before: ({ mock }) => why(mock.db), act: async (c) => { await settleUp(c); await press(c, "What you'd pay person by person"); await into(c, '1 other payment') } },
  'settle-did-you-pay': { before: payHandles, act: async (c) => { await settleUp(c); await press(c, "I've paid this"); await into(c, /Did you pay/) } },
  'settle-amount-changed': {
    before: payHandles,
    act: async (c) => {
      await settleUp(c)
      await press(c, /^Copy amount/)
      c.steps.push('somebody adds an expense, and the page is opened again')
      const one = c.mock.db.expenses.find((e) => e.description === 'Goggles bulk order')!
      c.mock.db.expenses.push({ ...one, id: uid(41), paid_by: P.olivia, amount: 80, base_currency_amount: 80, description: 'Extra lift passes', participant_ids: [P.priya] })
      c.mock.db.expense_splits.push({ ...c.mock.db.expense_splits.find((s) => s.expense_id === one.id)!, id: uid(42), expense_id: uid(41), user_id: P.priya, amount: 80, base_currency_amount: 80 })
      await c.page.reload()
      await idle(c.page)
      if (!(await c.page.getByRole('dialog').count())) await settleUp(c)
      await into(c, /The amount has changed to/)
    },
  },
  'settle-payer-no-signal': { before: payHandles, act: async (c) => { await settleUp(c); await offline(c); await into(c, 'Needs signal') } },
  'record-payment-no-signal': { act: async (c) => { await open(c, /Record a payment/); await offline(c); await into(c, 'Needs signal') } },
  'did-you-pay-no-signal': { before: payHandles, act: async (c) => { await settleUp(c); await press(c, "I've paid this"); await offline(c); await into(c, 'Needs signal') } },
  'settle-payer-frozen': {
    before: ({ mock }) => void Object.assign(japow(mock.db), { settlement_snapshot: { transactions: [], balances: [], created_at: at(-1) }, settlement_snapshot_at: at(-1), settlement_snapshot_by: P.olivia }),
    act: async (c) => { await settleUp(c); await into(c, /Nobody can add or change an expense/) },
  },
  'settle-remind-sheet': { before: payHandles, act: async (c) => { await settleUp(c); await press(c, 'Send a reminder'); await await idle(c.page) } },
  'settle-who-pays-whom': { act: async (c) => { await settleUp(c); await press(c, 'Copy who pays whom'); await idle(c.page) } },
  'settle-ask-them': { act: async (c) => { await settleUp(c); await press(c, 'Ask them'); await idle(c.page) } },
  'settle-finished-organiser': { act: async (c) => { await settleUp(c); await into(c, 'Everybody picks what they had') } },
  'settle-finished-member': { act: async (c) => { await settleUp(c); await into(c, 'Everybody picks what they had') } },
  'record-payment-other-currency': { act: async (c) => { await open(c, /Record a payment/); await press(c, 'Paid in another currency?'); await dialog(c.page).getByLabel('I paid ¥').fill('5500'); await into(c, /I paid/) } },
  'settle-payment-rows': { act: async (c) => { await settleUp(c); await into(c, 'Not confirmed yet') } },
  'settle-other-trips': {
    before: ({ mock }) => void (mock.db.settlements = mock.db.settlements.filter((s) => s.trip_id !== D.dolomites), Object.assign(dolomites(mock.db), { settlement_snapshot: null, settlement_snapshot_at: null, settlement_snapshot_by: null })),
    act: async (c) => { await settleUp(c); await tap(c, 'Not settled on other trips', button(dialog(c.page), /on other trips/)); await into(c, 'Add to this trip') },
  },
  'confirm-payment-not-received': { act: async (c) => into(c, "No, I haven't received it") },
  'settle-freeze-before-unfreezing': { act: async (c) => { await sheet(c); await into(c, /If you unfreeze/) } },

  'form-last-currency': {
    act: async (c) => {
      await add(c)
      await chooseYen(c)
      await amount(c).fill('4800')
      await title(c).fill('Ramen')
      await submit(c).click()
      await expect(c.page.getByRole('dialog')).toHaveCount(0)
      c.steps.push('add a yen expense, then open the form again')
      await add(c)
      await expect(button(dialog(c.page), 'Use GBP')).toBeVisible()
    },
  },
  'form-split-somebody-not-sure': { before: ({ mock }) => void tp(mock.db, P.elif, { confirmation_status: 'conditional', conditional_type: 'none' }), act: async (c) => { await add(c); await amount(c).fill('90'); await openSplit(c); await into(c, 'Not going, or not sure yet') } },
  'form-split-shares': {
    act: async (c) => {
      await add(c)
      await amount(c).fill('90')
      await openSplit(c)
      await press(c, 'Shares')
      await tap(c, 'fewer shares', dialog(c.page).getByRole('button', { name: /^Fewer shares for/ }).first())
      await into(c, 'Paying for a guest as well? Give yourself 2 shares.')
    },
  },
  'form-same-as-last-time': { before: ({ mock }) => lastSplit(mock.db, [P.olivia, P.priya]), act: async (c) => { await add(c); await amount(c).fill('90'); await title(c).fill('Taxi'); await into(c, /Split it like last time/) } },
  'form-same-as-last-time-eight': { before: ({ mock }) => lastSplit(mock.db, [P.olivia, P.priya, P.alex, P.siobhan, P.barty, P.elif, P.marcus]), act: async (c) => { await add(c); await amount(c).fill('90'); await title(c).fill('Taxi'); await into(c, /Split it like last time/) } },
  'form-leave-them-out': { before: ({ mock }) => void travel(mock.db, P.jun, '2027-01-27', '14:00:00'), act: async (c) => { await add(c); await amount(c).fill('90'); await title(c).fill('Taxi'); await into(c, /Were they part of it\?/) } },
  'form-no-signal-foreign': { act: async (c) => { await addOffline(c); if (await dialog(c.page).getByRole('button', { name: 'Currency: GBP' }).count()) await chooseYen(c); await amount(c).fill('4800'); await title(c).fill('Ramen'); await see(c, 'Keep on this phone') } },
  'form-no-answer': {
    before: async ({ page }) => { await page.route('**/rest/v1/rpc/save_expense', (route) => route.abort()) },
    act: async (c) => { await add(c); await amount(c).fill('48'); await title(c).fill('Ramen'); await submit(c).click(); await see(c, /We couldn't tell if that saved\./) },
  },
  'form-already-added': {
    act: async (c) => {
      let firstTry = true
      await c.page.route('**/rest/v1/rpc/save_expense', async (route) => {
        if (!firstTry) return route.fallback()
        firstTry = false
        const args = route.request().postDataJSON()
        c.mock.db.expenses.push({ status: null, receipt_url: null, option_id: null, ...args.p_expense, id: args.p_client_id, created_at: at(0), updated_at: at(0) })
        c.mock.db.expense_splits.push(...args.p_splits.map((s: Row, i: number) => ({ id: `lost-${i}`, expense_id: args.p_client_id, created_at: at(0), ...s })))
        await route.abort()
      })
      await add(c)
      await amount(c).fill('48')
      await title(c).fill('Ramen')
      await submit(c).click()
      await see(c, /We couldn't tell if that saved\./)
      await amount(c).fill('52')
      await press(c, 'Try again')
      await see(c, /This was already added as/)
    },
  },
  'today-two-kept': { act: async (c) => { await c.page.goto(`/${D.japow}/money`); await keep(c, 'Ramen', '48'); await keep(c, 'Taxi', '12'); await c.page.goto(`/${D.japow}`); await into(c, /on this phone, not added yet/) } },
  'money-one-kept': { act: async (c) => { await keep(c, 'Ramen', '48'); await into(c, /not added yet/) } },
  'money-kept-list': { act: async (c) => { await keep(c, 'Ramen', '48'); await keep(c, 'Taxi', '12'); await onPage(c, /not added yet/); await sheet(c) } },
  'today-kept-before-trip': { act: async (c) => { await c.page.goto(`/${D.japow}/money`); await keep(c, 'Ramen', '48'); await c.page.goto(`/${D.japow}`); await into(c, /not added yet/) } },
  'form-money-back': { act: async (c) => { await editExpense(c, 'Goggles bulk order'); await press(c, 'Got some money back?'); await field(c, 'How much came back?').fill('10'); await into(c, / − £10\.00 = /) } },
  'form-negative-amount': { act: async (c) => { await add(c); await amount(c).fill('-5'); await into(c, /For money back, open the expense/) } },
  'form-both-changed-split': {
    act: async (c) => {
      await editExpense(c, 'Goggles bulk order')
      await openSplit(c)
      await tap(c, 'leave Jun out', button(dialog(c.page), /Jun/))
      const e = goggles(c.mock.db)
      c.steps.push('somebody else changes who it is split between, then save')
      const mine = c.mock.db.expense_splits.filter((s) => s.expense_id === e.id)
      c.mock.db.expense_splits = [...c.mock.db.expense_splits.filter((s) => s.expense_id !== e.id), ...mine.filter((s) => s.user_id !== P.priya).map((s) => ({ ...s, amount: 27, base_currency_amount: 27 }))]
      Object.assign(e, { participant_ids: mine.filter((s) => s.user_id !== P.priya).map((s) => s.user_id), updated_at: new Date().toISOString() })
      await submit(c).click()
      await into(c, 'Keep my form as it is')
    },
  },
  'form-both-changed-photo': {
    before: ({ mock }) => void (goggles(mock.db).receipt_url = `${P.olivia}/goggles.jpg`),
    act: async (c) => {
      await editExpense(c, 'Goggles bulk order')
      c.steps.push('take a new photo while somebody else does too, then save')
      const chooser = c.page.waitForEvent('filechooser')
      await press(c, 'Replace receipt')
      const attach = c.page.getByRole('button', { name: /Just attach it|Choose a photo or PDF/ })
      if (await attach.filter({ visible: true }).count()) await attach.first().click()
      await (await chooser).setFiles(PHOTO)
      Object.assign(goggles(c.mock.db), { receipt_url: `${P.marcus}/theirs.jpg`, updated_at: new Date().toISOString() })
      await idle(c.page)
      await submit(c).click()
      await into(c, 'Use their photo')
    },
  },
  'form-itemised-no-signal': { act: async (c) => { await add(c); await amount(c).fill('48'); await title(c).fill('Dinner'); await openSplit(c); await dialog(c.page).getByText('Itemised', { exact: true }).click(); await offline(c); await into(c, 'Needs signal') } },
  'form-receipt-row-no-signal': { act: async (c) => { await addOffline(c); await into(c, 'Needs signal') } },
  'form-photo-then-no-signal': {
    before: ({ mock }) => reply(mock, 'functions/parse-receipt', { success: true, data: scanned() }),
    act: async (c) => {
      await add(c)
      await scanButton(c)
      const chooser = c.page.waitForEvent('filechooser')
      await tap(c, 'Just attach it', button(c.page, 'Just attach it'))
      await (await chooser).setFiles(PHOTO)
      await idle(c.page)
      await offline(c)
      await into(c, /No signal/)
    },
  },
  'form-photo-buttons-no-signal': { act: async (c) => { await add(c); await title(c).fill('Lift pass'); await scanButton(c); await offline(c); await into(c, 'Needs signal. What you typed is kept.') } },
  'form-upload-signal-lost': { act: async (c) => { await add(c); await title(c).fill('Lift pass'); await scanButton(c); const chooser = await choosePhoto(c); await offline(c); await c.page.route(`${SUPABASE_URL}/**`, (r) => r.abort()); await chooser.setFiles(PHOTO); await into(c, /Type the items in now/) } },
  'form-read-signal-lost': {
    act: async (c) => {
      await c.page.route('**/functions/v1/parse-receipt', async (route) => {
        await c.page.context().setOffline(true)
        await route.abort()
      })
      await add(c)
      await title(c).fill('Lift pass')
      await scanButton(c)
      await (await choosePhoto(c)).setFiles(PHOTO)
      await into(c, /Your photo is kept\. Type the items in now/)
    },
  },
  'form-still-loading': {
    before: async ({ page }) => { await page.route(/\/assets\/ExpenseEditorWizard-[\w-]+\.js$/, () => new Promise<void>(() => {})) },
    act: async (c) => { await onPage(c, 'Add expense'); await expect(dialog(c.page).getByRole('status', { name: 'Loading' })).toBeVisible() },
  },
  'form-would-not-load': {
    before: async ({ page }) => {
      await page.route(/\/assets\/ExpenseEditorWizard-[\w-]+\.js$/, (route) => route.abort())
      await page.addInitScript(() => window.sessionStorage.setItem('bundle-heal-at', String(Date.now())))
    },
    act: async (c) => { await onPage(c, 'Add expense'); await see(c, "Couldn't open the form. Try again.") },
  },

  'stand-offer-ended': { before: ({ mock }) => void tp(mock.db, P.tom, { waitlist_offer_expires_at: at(1.5) }) },
  'stand-just-said-yes': {
    before: ({ mock }) => void (japow(mock.db).capacity_limit = 12),
    act: async (c) => {
      await rsvp(c, /^I.m in/)
      await dialog(c.page).getByRole('checkbox', { name: /I.m in/ }).check()
      await press(c, /^I.m in$/)
      await into(c, "You're in. Next: add when you arrive.")
    },
  },
  'stand-nothing-to-do': {
    before: ({ mock }) => {
      noTodos(mock.db)
      Object.assign(mock.db.expenses.find((e) => e.id === D.expPendingClaim)!, { claims_closed_at: at(-0.1), status: 'allocated' })
      travel(mock.db, P.priya, '2027-01-23', '09:15:00')
      travel(mock.db, P.priya, '2027-01-31', '21:00:00', { direction: 'departure' })
    },
    act: async (c) => into(c, 'Nothing needs you right now.'),
  },
  'stand-dates-not-decided': { before: ({ mock }) => datesAsked(mock.db), act: async (c) => into(c, /Dates not decided/) },
  'stand-you-said-dates-work': { before: ({ mock }) => datesDecided(mock.db), act: async (c) => into(c, /works for you\./) },
  'stand-payment-to-confirm': { act: async (c) => into(c, "Did Jun's £150.00 arrive?") },
  'note-composer-keep-at-top': { act: async (c) => { await postNote(c, 'Bring cash for the small places.', false); await into(c, 'Keep at the top') } },
  'note-posted-tell-the-group': { act: async (c) => { await postNote(c, 'Bring cash for the small places.'); await see(c, 'Note posted') } },
  'note-tell-the-group-sheet': { act: async (c) => { await postNote(c, 'Bring cash for the small places.'); await onPage(c, 'Tell the group'); await sheet(c) } },
  'todos-if-you-get-a-place': { act: async (c) => { await sheet(c); await into(c, 'If you get a place') } },
  'stand-finished-reminders-on': { before: ({ mock }) => void (dolomites(mock.db).chase_settings = { enabled: true }), act: async (c) => into(c, "We'll email you if that changes.") },
  'stand-finished-reminders-off': { before: ({ mock }) => { dolomites(mock.db).chase_settings = { enabled: true }; who(mock.db, P.priya).email_notifications_enabled = false; tp(mock.db, P.priya, { reminders_muted: true }, D.dolomites) }, act: async (c) => into(c, 'Nothing here needs you any more.') },

  'essentials-twelve-bookings': { before: ({ mock }) => { const b = mock.db.bookings[2]; for (let i = 0; i < 12; i++) mock.db.bookings.push({ ...b, id: uid(400 + i), title: `Booking number ${i + 1} with a longish name`, confirmation_ref: `LONGREFERENCE-${1000 + i}`, booking_date: '2027-01-26' }) }, act: essentialsCard },
  'essentials-stay-no-address': { before: ({ mock }) => { for (const p of mock.db.places) if (p.name === 'Villa Shirakaba') p.address = null; Object.assign(stay(mock.db), { location: null }) }, act: essentialsCard },
  'essentials-nothing': { before: ({ mock }) => { mock.db.bookings = []; mock.db.trip_timeline_events = mock.db.trip_timeline_events.filter((e) => e.category !== 'accommodation') }, act: async (c) => into(c, 'Add expense') },
  'essentials-show-at-the-door': { act: async (c) => { await essentialsCard(c); await tap(c, 'the stay', button(c.page.getByRole('region', { name: 'Good to have' }), /^Villa Shirakaba/)); await sheet(c) } },
  'essentials-bookings-and-references': { act: async (c) => { await essentialsCard(c); await tap(c, 'All bookings', button(c.page.getByRole('region', { name: 'Good to have' }), /All bookings/)); await sheet(c) } },
  'plan-days-references': { act: async (c) => { await planLens(c, 'Days'); await onPage(c, 'Past days'); await into(c, /REF-1001/) } },
  'plan-item-address-organiser': { act: sheet },
  'plan-item-address-member': { act: sheet },
  'plan-item-no-place': { act: sheet },
  'share-day': { act: async (c) => { await planLens(c, 'Days'); await tap(c, 'share the day', button(c.page, /^Share (the plan for )?(Sun|Mon|Tue|Wed|Thu|Fri|Sat)/)); await sheet(c) } },
  'share-whole-plan': { act: async (c) => { await planLens(c, 'Days'); await tap(c, 'share the plan', button(c.page, /^Share the (whole )?plan$/)); await sheet(c) } },
  'share-item': { act: async (c) => { await sheet(c); await open(c, 'Share', 'sheet') } },
  'plan-saved-tell-the-group': { act: async (c) => { await movePlanItem(c); await see(c, 'Saved') } },
  'plan-tell-the-group-sheet': { act: async (c) => { await movePlanItem(c); await onPage(c, 'Tell the group'); await expect(c.page.getByRole('dialog', { name: 'Tell the group' })).toBeVisible() } },
  'plan-editor-changed-meanwhile': {
    act: async (c) => {
      await sheet(c)
      await press(c, 'Edit')
      await sheet(c)
      await dialog(c.page).getByLabel(/^Start/).first().fill('20:45')
      c.steps.push('somebody else moves it meanwhile, then save')
      moveDinner(c.mock.db)
      await press(c, /^Save/)
      await into(c, /Someone else/)
    },
  },
  'essentials-codes': { before: ({ mock }) => codes(mock, TEN_CODES), act: async (c) => { await essentialsCard(c); await into(c, 'Codes and numbers (10)') } },
  'essentials-add-code': {
    before: ({ mock }) => codes(mock, TEN_CODES),
    act: async (c) => {
      await essentialsCard(c)
      await onPage(c, /Codes and numbers \(10\)/)
      await sheet(c)
      await press(c, 'Add a code or number')
      await sheet(c)
    },
  },
  'today-now-next-note': { before: ({ mock }) => void (mock.db.trip_timeline_events.find((e) => e.title === 'Onsen')!.description = 'Towels are at reception.'), act: async (c) => into(c, /Tokyo time/) },

  'people-offer-sheet': { before: ({ mock }) => offered(mock), act: async (c) => { await onPage(c, /^A place is offered to you/); await sheet(c) } },
  'people-offer-terms': { before: ({ mock }) => offered(mock), act: async (c) => { await onPage(c, /^A place is offered to you/); await press(c, 'Take the place'); await sheet(c) } },
  'people-reply-first-step': { before: ({ mock }) => addOpenTrip(mock.db), act: sheet },
  'people-reply-im-in-terms': { before: ({ mock }) => { addOpenTrip(mock.db); mock.db.bookings.push({ ...mock.db.bookings[0], id: uid(60), trip_id: D.annecy, expense_id: null, timeline_event_id: null, option_id: null, place_id: null, status: 'paid' }) }, act: async (c) => rsvp(c, /^I.m in/) },
  'people-reply-not-sure': { before: ({ mock }) => addOpenTrip(mock.db), act: async (c) => { await rsvp(c, /^Not sure yet/); await press(c, 'A date'); await press(c, 'Someone else'); await into(c, 'Everyone on the trip can see this.') } },
  'people-youre-going': { act: async (c) => { await onPage(c, /^Change my reply/); await into(c, /At the moment you owe/) } },
  'people-cancel-my-place': { act: async (c) => { await onPage(c, /^Change my reply/); await press(c, "Can't make it: cancel my place"); await into(c, /At the moment you owe/) } },
  'people-reminded': { before: ({ mock }) => void mock.db.notifications.push({ ...mock.db.notifications[0], id: uid(61), user_id: P.nora, kind: 'pending_rsvp', sent_at: at(-2), status: 'sent' }), act: async (c) => into(c, /reminded 3 days ago/) },
  'people-sheet-organiser': { act: (c) => person(c, 'Alexander') },
  'people-sheet-member': { act: (c) => person(c, 'Alexander') },
  'people-reply-for-somebody': { before: ({ mock }) => replyFor(mock.db), act: async (c) => { await person(c, 'Nora'); await open(c, 'Write down their reply', 'sheet'); await tap(c, 'Going', dialog(c.page).getByRole('radio', { name: /^Going/ })) } },
  'people-arrivals': { act: async (c) => { await onPage(c, /^Arrivals and departures/); await sheet(c) } },
  'people-arrivals-share': { act: async (c) => { await onPage(c, /^Arrivals and departures/); await open(c, 'Share', 'sheet') } },
  'travel-same-day': { before: ({ mock }) => { travel(mock.db, P.priya, '2027-01-23', '11:00:00') }, act: async (c) => into(c, /the same day, also at NRT/) },
  'people-replies-and-places-below': { act: async (c) => { await replies(c); await dialog(c.page).getByLabel('Places (optional)').fill('2'); await into(c, /already going/) } },
  'people-replies-and-places-more': { act: async (c) => { await more(c); await into(c, 'Reset replies') } },
  'people-add-replies-off': { before: ({ mock }) => void (japow(mock.db).confirmation_enabled = false), act: async (c) => { await onPage(c, /^Invite someone/); await into(c, /You aren't asking/) } },

  'new-trip-people-step': { act: startNewTrip },
  'today-setup-list': { before: ({ mock }) => void Object.assign(mock.db.trips.find((t) => t.id === D.sail)!, { created_at: at(-0.01), confirmation_enabled: false }), act: async (c) => into(c, 'Hide this') },
  'edit-move-the-trip': { act: moveTrip },
  'edit-dates-changed-meanwhile': {
    act: async (c) => {
      await editDates(c)
      c.steps.push('another organiser moves the dates meanwhile')
      Object.assign(japow(c.mock.db), { start_date: '2027-03-07', end_date: '2027-03-14', updated_at: new Date().toISOString() })
      await wake(c.page)
      await c.page.waitForTimeout(1000)
      if (!(await c.page.getByText(/changed/i).filter({ visible: true }).count())) await press(c, 'Save changes')
      await into(c, /changed/)
    },
  },
  'edit-tell-the-group': { act: moveAndTell },
  'remind-several': { before: shareSheetBefore(), act: (c) => remind(c, 'Priya') },
  'remind-one': { before: shareSheetBefore(), act: (c) => remind(c, 'Jun') },
  'remind-again-today': {
    before: ({ mock }) => void mock.db.activity_feed.push({ id: uid(62), trip_id: D.japow, actor: P.olivia, verb: 'nudge_drafted', entity: { type: 'participant', id: P.jun, label: 'Jun Tanaka' }, metadata: null, created_at: at(-0.01) }),
    act: async (c) => { await openOnConsole(c, 'Jun'); await press(c, 'Send a reminder'); await into(c, 'Not now') },
  },
  'message-everybody': {
    act: async (c) => {
      await consoleView(c, /By item/)
      await tap(c, 'an item', button(dialog(c.page), /passport number|travel insurance/))
      await press(c, 'One message to the group')
      await sheet(c)
    },
  },
  'waiting-on-replies-off': { before: ({ mock }) => void Object.assign(japow(mock.db), { confirmation_enabled: false, chase_settings: { enabled: false } }), act: console_ },
  'organise-plan-the-next': { act: async (c) => { await sheet(c); await into(c, 'Plan the next one') } },
  'new-trip-next-people': {
    act: async (c) => {
      await sheet(c)
      await press(c, /^Plan the next one/)
      await sheet(c)
      const d = dialog(c.page)
      await d.getByLabel(/^Trip name/).fill('Dolomites 2027')
      await press(c, 'Next')
      await d.getByLabel(/^Start date/).fill('2027-03-20')
      await d.getByLabel(/^End date/).fill('2027-03-27')
      await press(c, 'Next')
      await into(c, /Marcus/)
    },
  },
  'booking-add-amount': {
    act: async (c) => {
      await consoleView(c, /Bookings/)
      await press(c, /add a booking/i)
      await sheet(c)
      await dialog(c.page).getByRole('combobox', { name: 'Status' }).selectOption({ label: 'Paid' })
      await dialog(c.page).getByRole('textbox', { name: /^Amount/ }).fill('120')
      await into(c, 'Paid by')
    },
  },

  'claim-nothing-tapped': { act: async (c) => into(c, "That's everything") },
  'claim-how-sharing-works': { act: async (c) => { await onPage(c, 'How sharing works'); await into(c, /Tokyo/) } },
  'claim-kept-picks': { act: async (c) => { await claimTap(c, /One more Gyoza/); await c.page.waitForTimeout(400); await c.page.reload(); await idle(c.page); await into(c, /Your picks were kept/) } },
  'claim-not-saved': {
    act: async (c) => {
      await claimTap(c, /One more Gyoza/)
      c.steps.push('the payer closes the receipt meanwhile')
      Object.assign(c.mock.db.expenses.find((e) => e.id === D.expPendingClaim)!, { claims_closed_at: new Date().toISOString() })
      await wake(c.page)
      await into(c, /Not saved/)
    },
  },
  'claim-claimed-by-others': {
    before: ({ mock }) => {
      const base = mock.db.expense_item_claims.find((x) => x.expense_id === D.expPendingClaim)!
      const line = mock.db.expense_line_items.find((l) => l.expense_id === D.expPendingClaim && l.name_english === 'Gyoza plate')!
      for (const [i, u, q, m] of [[0, P.marcus, 2, 1400], [1, P.alex, 1, 700]] as const) mock.db.expense_item_claims.push({ ...base, id: uid(70 + i), line_item_id: line.id, user_id: u, quantity_claimed: q, amount_owed: m, created_by: u })
    },
    act: async (c) => into(c, /picked this\./),
  },
  'claim-original-shown': { act: async (c) => { await onPage(c, 'Show the original'); await into(c, /カツカレー/) } },
  'receipt-link-no-signal': { act: async (c) => { await idle(c.page); await offline(c); await into(c, /No signal/) } },
  'answer-flow-finished': {
    act: async (c) => {
      await sheet(c)
      const skip = button(dialog(c.page), 'Skip for now')
      for (let i = 0; i < 6 && (await skip.filter({ visible: true }).count()); i++) await press(c, 'Skip for now')
      c.steps.push('to the finish')
    },
  },
  'question-who-chose': { act: async (c) => { await planLens(c, 'Questions'); await tap(c, 'the dinner question', button(c.page, /^Where should the big Saturday dinner/)); await sheet(c); await tap(c, 'who chose', button(dialog(c.page), /^Who chose Kappa-tei/)); await c.page.waitForTimeout(400) } },
  'profile-emails-two-money-off': { before: ({ mock }) => void (who(mock.db, P.priya).personal_emails_enabled = false), act: sheet },
  'profile-emails-not-available': { before: ({ mock }) => missing(mock, 'get_my_profile'), act: sheet },
  'profile-what-others-see': { act: async (c) => { await profile(c); await open(c, /^What others can see/) } },
  'unsubscribe-everything': { before: ({ mock }) => reply(mock, 'functions/email-unsubscribe', { ok: true, state: 'confirm', scope: 'all' }) },
  'sign-out-with-kept': {
    act: async (c) => {
      await keep(c, 'Ramen', '48')
      await c.page.goto(`/${D.japow}`)
      await profile(c)
      await onPage(c, 'Sign out')
      await into(c, 'Sign out anyway')
    },
  },
  'admin-not-available': { before: ({ mock }) => missing(mock, 'get_my_profile') },
  'admin-users-not-available': { before: ({ mock }) => missing(mock, 'list_users_for_admin') },
  'sign-in-just-signed-out': {
    act: async (c) => {
      await profile(c)
      await onPage(c, 'Sign out')
      await tap(c, 'Sign out, to confirm', dialog(c.page).getByRole('button', { name: 'Sign out' }))
      await expect(c.page).toHaveURL(/\/login$/)
      await see(c, 'Sign in')
    },
  },
  'sign-up-welcome-unnamed': {
    before: ({ mock }) => {
      signup(mock)
      reply(mock, 'rpc/join_trip_via_link', { trip_id: D.japow, joined: true, already_member: false })
      Object.assign(who(mock.db, P.marcus), { full_name: null, first_name: null, last_name: null })
      mock.currentUserId = P.nora
    },
    act: async (c) => {
      await onPage(c, 'Join this trip')
      await c.page.getByLabel(/^Email/).fill('nora@example.test')
      await c.page.getByLabel(/^First name/).fill('Nora')
      await c.page.getByLabel(/^Last name/).fill('Whitcombe')
      await onPage(c, 'Send my code')
      await c.page.getByLabel(/^6-digit code/).fill('123456')
      await onPage(c, 'Verify and create my account')
      await see(c, 'Continue')
      await idle(c.page)
    },
  },
  'money-payer-left': { before: ({ mock }) => void tp(mock.db, P.olivia, { active: false }), act: async (c) => openExpense(c, 'Villa Shirakaba') },

  'today-new-since-one': { act: async (c) => { await comeBack(c, moveDinner); await into(c, /^New since/) } },
  'today-new-since-twelve': { act: async (c) => { await comeBack(c, events(12)); await into(c, 'Show 7 more') } },
  'today-note-sheet': {
    act: async (c) => {
      await comeBack(c, (db) => void db.trip_notes.push({ id: uid(80), trip_id: D.japow, user_id: P.marcus, note_type: 'note', content: 'Bring cash', created_at: at(0), updated_at: at(0) }))
      await tap(c, 'the note row', button(c.page.getByTestId('since-row'), /New note/))
      await sheet(c)
    },
  },
  'cost-planned-only': { before: ({ mock }) => noExpenses(mock.db), act: async (c) => intoRegion(c, 'Your cost') },
  'cost-logged-and-planned': { before: ({ mock }) => void (mock.db.expenses = mock.db.expenses.filter((e) => e.trip_id !== D.japow || e.category === 'food'), mock.db.bookings = []), act: async (c) => intoRegion(c, 'Your cost') },
  'cost-unsure': { before: ({ mock }) => { const e = mock.db.expenses.find((x) => x.id === D.expVilla)!; Object.assign(e, { category: 'accommodation', option_id: null, booking_id: null }); mock.db.bookings = mock.db.bookings.map((b) => ({ ...b, expense_id: null })) }, act: async (c) => intoRegion(c, 'Your cost') },
  'cost-waitlist': { before: ({ mock }) => void (mock.db.expense_splits = mock.db.expense_splits.filter((s) => s.user_id !== P.hannah)), act: async (c) => intoRegion(c, 'Your cost') },
  'cost-finished': { act: async (c) => { await onPage(c, /See what.s in it/); await idle(c.page) } },
  'cost-whats-in-it': { act: async (c) => { await intoRegion(c, 'Your cost'); const b = button(c.page.getByRole('region', { name: 'Your cost' }), /What’s in it/); if ((await b.getAttribute('aria-expanded')) !== 'true') await b.click(); await into(c, 'Already bought') } },
  'today-recent-activity': { act: async (c) => { await onPage(c, 'Recent activity'); await into(c, /added an expense|added/) } },

  'freeze-step-both-choices': { before: ({ mock }) => chain(mock.db), act: freezeStep },
  'freeze-step-list-changed': {
    before: ({ mock }) => chain(mock.db),
    act: async (c) => {
      await freezeStep(c)
      c.steps.push('an expense is added meanwhile, then "Freeze balances"')
      const base = c.mock.db.expenses.find((e) => e.id === uid(20))!
      c.mock.db.expenses.push({ ...base, id: uid(21), description: 'Fuel' })
      c.mock.db.expense_splits.push({ ...c.mock.db.expense_splits.find((s) => s.id === 'split-chain')!, id: 'split-fuel', expense_id: uid(21) })
      await press(c, 'Freeze balances')
      await into(c, /The payments changed while this was open/)
    },
  },
  'freeze-section': { before: ({ mock }) => chain(mock.db), act: async (c) => { await settleUp(c); await into(c, /^Freeze balances/) } },
  'freeze-leftovers': { act: async (c) => { await settleUp(c); await press(c, 'Freeze balances'); await into(c, 'Share it out, then freeze') } },
  'freeze-somebody-just-after': {
    before: ({ mock }) => {
      chain(mock.db)
      answerFreeze(mock, (db) => Object.assign(japow(db), { settlement_snapshot_by: P.marcus, settlement_snapshot: { transactions: [], balances: [], created_at: '2026-01-01T00:00:00.000Z' } }))
    },
    act: async (c) => { await freezeStep(c); await press(c, 'Freeze balances'); await see(c, /froze the balances just after you/) },
  },
  'settle-without-this-payment': { before: ({ mock }) => { chain(mock.db); answerFreeze(mock) }, act: async (c) => { await payBack(c); await settleUp(c); await into(c, /This is part of it|more than needed|expecting a payment|this is extra|left to come|would be money to pay back/) } },
  'money-without-this-payment': { before: ({ mock }) => { chain(mock.db); answerFreeze(mock) }, act: async (c) => { await payBack(c); await into(c, /this is extra|left to come|would be money to pay back/) } },
  'payment-details-hidden-member': { before: ({ mock }) => { simpleMoney(mock.db); mock.hiddenPayees.add(P.olivia) }, act: async (c) => { await settleUp(c); await into(c, /Ask an organiser/) } },
  'payment-details-hidden-record': { before: ({ mock }) => { simpleMoney(mock.db); mock.hiddenPayees.add(P.olivia) }, act: async (c) => { await settleUp(c); await press(c, 'Record a payment'); await sheet(c) } },
  'payment-details-hidden-organiser': { before: ({ mock }) => { simpleMoney(mock.db, [P.marcus]); mock.hiddenPayees.add(P.olivia) }, act: async (c) => { await settleUp(c); await into(c, /Ask Olivia how to pay/) } },
  'leave-waiting-payment': {
    before: ({ mock }) => {
      simpleMoney(mock.db)
      mock.db.settlements.push(payment('w-full', P.priya, P.olivia, 100))
      reply(mock, 'rpc/trip_leave_check', { can_leave: false, blockers: [{ code: 'open_payment', amount: 100, currency: 'GBP', direction: 'pay', status: 'marked_paid', other_name: 'Olivia Harrington' }, { code: 'balance', net_minor: -10000, currency: 'GBP' }] })
    },
    act: async (c) => { await openMenu(c, 'Leave trip'); await into(c, /hasn.t confirmed your/) },
  },
  'money-what-you-paid-net': { act: sheet },

  'good-to-have-day-8': { before: ({ mock }) => codes(mock) },
  'good-to-have-day-7': { before: ({ mock }) => codes(mock), act: essentialsCard },
  'good-to-have-day-1': { before: ({ mock }) => codes(mock), act: essentialsCard },
  'good-to-have-organising-row': { before: ({ mock }) => codes(mock, []), act: async (c) => into(c, 'Add door codes and Wi-Fi') },
  'codes-nothing-yet': { before: ({ mock }) => codes(mock, []), act: codesSheet },
  'codes-add-before-the-trip': { before: ({ mock }) => codes(mock, []), act: async (c) => { await codesSheet(c); await press(c, 'Add a code or number'); await sheet(c) } },
  'codes-add-replies-off': { before: ({ mock }) => { codes(mock, []); japow(mock.db).confirmation_enabled = false }, act: async (c) => { await codesSheet(c); await press(c, 'Add a code or number'); await sheet(c) } },
  'good-to-have-no-place': { before: ({ mock }) => { mock.unplaced.add(P.priya); codes(mock, null) }, act: essentialsCard },
  'note-with-a-code': { before: ({ mock }) => codes(mock, []), act: async (c) => { await postNote(c, 'The door code is 4471#.', false); await into(c, 'Codes are safer under Good to have.') } },
  'tell-the-group-with-a-code': { before: ({ mock }) => { groupMessagesOn(mock); codes(mock) }, act: async (c) => { await moveAndTell(c); await field(c, 'Message').fill('New dates. The door code is 4471#.'); await into(c, /code/i) } },
  'tell-the-group-refused': {
    before: ({ mock }) => {
      groupMessagesOn(mock)
      codes(mock)
      reply(mock, 'rpc/tell_group', { code: '22023', hint: 'holds_code', message: 'That message has a saved code or number in it. Take it out: people who are going can see it on Today.' }, 400)
    },
    act: async (c) => {
      await moveAndTell(c)
      await field(c, 'Message').fill('New dates. The door is 4471.')
      await press(c, 'Put it in the next daily email')
      await into(c, /This has a door code or booking number in it/)
    },
  },
  'today-frozen-since': { act: async (c) => into(c, /Balances are frozen/) },

  'people-not-joined': { before: ({ mock }) => void mock.notJoined.add(P.nora), act: async (c) => into(c, /hasn't joined yet/) },
  'people-not-joined-sheet': { before: ({ mock }) => { mock.notJoined.add(P.nora); link(mock.db) }, act: (c) => person(c, 'Nora') },
  'people-send-link-message': { before: ({ mock }) => { mock.notJoined.add(P.nora); link(mock.db) }, act: async (c) => { await shareSheet(c); await person(c, 'Nora'); await open(c, 'Send the trip link', 'sheet') } },
  'people-send-link-no-link': { before: ({ mock }) => void mock.notJoined.add(P.nora), act: async (c) => { await person(c, 'Nora'); await open(c, 'Send the trip link', 'sheet') } },
  'people-same-name': { before: ({ mock }) => void Object.assign(who(mock.db, P.jun), { full_name: 'Marcus Oyelaran', first_name: 'Marcus', last_name: 'Oyelaran' }), act: async (c) => into(c, 'jun@example.test') },
  'people-no-place': { before: ({ mock }) => void mock.unplaced.add(P.elif), act: async (c) => into(c, /said yes after replies closed/) },
  'people-give-a-place': { before: ({ mock }) => void mock.unplaced.add(P.elif), act: async (c) => { await onPage(c, 'Elif said yes after replies closed'); await sheet(c) } },
  'waiting-on-not-joined': { before: ({ mock }) => void mock.notJoined.add(P.jun), act: async (c) => { await openOnConsole(c, 'Jun'); await into(c, /Send the trip link/) } },
  'emails-skipped-reasons': {
    before: ({ mock }) => {
      mock.notJoined.add(P.nora)
      link(mock.db)
      const sent = (n: number, user_id: string, detail: string | null, extra: Row = {}) => ({ id: uid(90 + n), trip_id: D.japow, user_id, kind: 'pending_rsvp', entity_type: null, entity_id: null, channel: detail ? 'skipped' : 'email', dedupe_key: `s${n}`, sent_at: at(-0.001 * n), status: detail ? 'skipped' : 'sent', title: null, detail, ...extra })
      mock.db.notifications.push(sent(1, P.nora, 'not_joined'), sent(2, P.priya, 'personal_off'), sent(3, P.jun, 'no_email'), sent(4, P.priya, null, { kind: 'group_update' }))
    },
    act: (c) => consoleView(c, /Emails/),
  },
  'invitation-tick-off': { before: ({ mock }) => void Object.assign(japow(mock.db), { message_on_invite: false, message_on_invite_by: null }), act: async (c) => { await more(c); await into(c, 'Show this on the invitation too') } },
  'invitation-tick-with-code': {
    before: ({ mock }) => void Object.assign(japow(mock.db), { message_on_invite: false, message_on_invite_by: null }),
    act: async (c) => {
      await more(c)
      await dialog(c.page).getByRole('checkbox', { name: 'Show this on the invitation too' }).check()
      await dialog(c.page).getByLabel('Message to the group (optional)').fill(`Door code is 4471#. ${'Villa sleeps eight and flights are your own. '.repeat(14)}`)
      await into(c, /This looks like a code/)
    },
  },
  'invitation-tick-changed-meanwhile': {
    before: ({ mock }) => void Object.assign(japow(mock.db), { message_on_invite: false, message_on_invite_by: null }),
    act: async (c) => {
      await more(c)
      await dialog(c.page).getByLabel('Places (optional)').fill('9')
      c.steps.push('another organiser changes the settings')
      Object.assign(japow(c.mock.db), { message_on_invite: true, message_on_invite_by: P.marcus, confirmation_message: 'Deposits by Friday please.', updated_at: new Date().toISOString() })
      await wake(c.page)
      await into(c, /Somebody else changed these settings/)
    },
  },
  'reply-for-they-said-no': {
    before: ({ mock }) => {
      replyFor(mock.db)
      reply(mock, 'rpc/set_reply_for', { code: 'P0001', hint: 'they_said_no', message: 'They said they are not going themselves. Ask them to change it.' }, 400)
    },
    act: async (c) => {
      await person(c, 'Nora')
      await open(c, 'Write down their reply', 'sheet')
      await tap(c, 'Going', dialog(c.page).getByRole('radio', { name: /^Going/ }))
      await press(c, 'Save reply')
      await into(c, /so only they can change it/)
    },
  },
  'reply-for-not-joined': { before: ({ mock }) => { replyFor(mock.db); mock.notJoined.add(P.nora) }, act: async (c) => { await person(c, 'Nora'); await open(c, 'Write down their reply', 'sheet') } },
  'add-a-person-done': {
    before: ({ mock }) => {
      reply(mock, 'rpc/list_addable_people', [{ id: uid(95), full_name: 'Rosa Lind', first_name: 'Rosa', last_name: 'Lind', avatar_url: null, avatar_data: null, was_removed: false }])
      first(mock, { match: (t) => t === 'rpc/add_trip_participant', status: 204 })
    },
    act: async (c) => {
      await onPage(c, /^Invite someone/)
      await press(c, 'Add someone who already has an account')
      await press(c, 'Add to the trip')
      await see(c, /Send them the trip link/)
    },
  },
  'dashboard-answer-about-a-payment': { before: ({ mock }) => dash(mock, { attention: 3, attention_items: [{ kind: 'respond_payment', n: 2 }, { kind: 'confirm_payment', n: 1 }] }) },
  'people-offer-and-withdraw': { before: ({ mock }) => offered(mock), act: async (c) => into(c, 'Withdraw offer') },
  'assistant-im-in-card': {
    before: ({ mock }) => {
      tp(mock.db, P.priya, { confirmation_status: 'pending' })
      japow(mock.db).capacity_limit = 12
      const turn = uid(96)
      const msg = (n: number, role: string, content: string) => ({ id: uid(97 + n), trip_id: D.japow, role, content, user_id: P.priya, thread_user_id: P.priya, turn_id: turn, metadata: null, actions_executed: null, had_write_actions: false, created_at: at(-0.01 + n / 10000) })
      mock.db.trip_chat_messages.push(msg(0, 'user', 'I am in'), msg(1, 'assistant', 'Nothing is sent until you confirm it.'))
      mock.db.chat_actions.push({ id: uid(99), trip_id: D.japow, user_id: P.priya, turn_id: turn, message_id: uid(98), kind: 'rsvp', params: { answer: 'in', status: 'confirmed', user_id: P.priya, note: null }, preview: {}, basis: { previous_status: 'pending' }, requires: 'review', status: 'proposed', result: null, error: null, edited: false, created_at: at(-0.009), expires_at: at(1), started_at: null, finished_at: null })
    },
    act: async (c) => { await onPage(c, 'Ask the assistant'); await expect(c.page.getByTestId('action-card')).toBeVisible(); await idle(c.page) },
  },
  'booking-with-a-file': {
    before: ({ mock }) => {
      codes(mock, [])
      Object.assign(mock.db.bookings[0], { document_url: `${P.olivia}/bookings/ticket.pdf` })
    },
    act: async (c) => { await consoleView(c, /Bookings/); await tap(c, 'the villa booking', button(dialog(c.page), /^Villa Shirakaba/)); await sheet(c); await into(c, 'PDF attached') },
  },

  'off-people': {},
  'off-person-sheet': { act: (c) => person(c, 'Nora') },
  'off-today': {},
  'off-organising': { act: async (c) => into(c, 'Organising') },
  'off-booking': { act: async (c) => { await consoleView(c, /Bookings/); await press(c, /add a booking/i); await sheet(c) } },
  'off-emails': { act: sheet },
  'off-replies-and-places': { act: replies },
  'off-tell-the-group': { act: moveAndTell },
}

/* ------------------------------------------------------------------ longer set-ups */

function dash(mock: MockBackend, row: Row) {
  const trip = japow(mock.db)
  reply(mock, 'rpc/my_dashboard', [{ trip, is_member: true, my_role: 'participant', going: 8, invited: 1, participant_count: 12, capacity: 8, attention: 0, ...row }])
}
function preview(mock: MockBackend, extra: Row) {
  reply(mock, 'rpc/get_invitation_preview', [{ trip_name: 'Japow 2027', location: 'Hakuba, Nagano, Japan', start_date: '2027-01-24', end_date: '2027-01-31', accent_seed: D.japow, estimated_cost: 620, cost_currency: 'GBP', confirmed_count: 6, organizer_first_name: 'Olivia', ...extra }])
}
function signup(mock: MockBackend, check: Row = { status: 'valid', invitation_id: 'i1', trip_id: D.japow }) {
  first(mock, { match: (t, _m, b) => t === 'functions/invite-signup' && (b as Row)?.action === 'check', body: check })
  first(mock, { match: (t, _m, b) => t === 'functions/invite-signup' && (b as Row)?.action === 'signup', body: { status: 'verify', invitation_id: 'i1', trip_id: D.japow, email_sent: true } })
}
function missing(mock: MockBackend, name: string) {
  // Without the function the app reads its own row from the table, which after the lockdown gives names and the picture only.
  if (name === 'get_my_profile') {
    first(mock, {
      match: (t, m) => t === 'rest/users' && m === 'GET',
      get body() {
        const u = mock.user()
        return { id: u.id, full_name: u.full_name, first_name: u.first_name, last_name: u.last_name, avatar_url: u.avatar_url, avatar_data: u.avatar_data, deleted_at: null }
      },
    })
  }
  reply(mock, `rpc/${name}`, { code: 'PGRST202', message: `Could not find the function public.${name}(args) in the schema cache` }, 404)
}
/** Olivia pays something for Marcus alone, so "fewest payments" sends all of Priya's money to one person. */
function why(db: Db) {
  chain(db)
}
function lastSplit(db: Db, people: string[]) {
  const base = goggles(db)
  db.expenses.push({ ...base, id: uid(51), paid_by: P.olivia, created_by: P.olivia, description: 'Last one', participant_ids: people, created_at: at(-0.001), payment_date: at(0).slice(0, 10), client_id: null })
  const split = db.expense_splits.find((s) => s.expense_id === base.id)!
  db.expense_splits.push(...people.map((user_id, i) => ({ ...split, id: uid(520 + i), expense_id: uid(51), user_id, amount: 10 })))
}
function noExpenses(db: Db) {
  db.expenses = []
  db.expense_splits = []
  db.expense_line_items = []
  db.expense_item_claims = []
  db.expense_allocation_links = []
  db.settlements = []
  db.bookings = db.bookings.map((b) => ({ ...b, expense_id: null }))
}
function datesSection(db: Db, status: string) {
  const base = db.planning_sections.find((s) => s.id === D.qDayTrip)!
  const id = uid(600)
  db.planning_sections.unshift({ ...base, id, order_index: -1, title: 'Which dates?', description: null, status, section_type: 'dates', voting_method: 'approval', allow_multiple_selections: true, vote_deadline: at(6), metadata: { decision_shape: 'vote', dates: true, date_poll: true } })
  const option = { ...db.options.find((o) => o.section_id === D.qDayTrip)! }
  // The Nozawa day trip also asks for dates; here the trip's own dates question is the only one with dates on it.
  for (const o of db.options) if (o.section_id === D.qDayTrip) o.metadata = null
  for (const [i, start, end, label] of [[0, '2027-01-24', '2027-01-31', '24–31 Jan'], [1, '2027-02-07', '2027-02-14', '7–14 Feb']] as const) {
    db.options.push({ ...option, id: uid(601 + i), section_id: id, title: label, order_index: i, metadata: { date_range: { start, end } } })
  }
  return id
}
function datesAsked(db: Db) {
  const id = datesSection(db, 'in_progress')
  Object.assign(japow(db), { chase_settings: { dates_pending: true, dates_section_id: id } })
}
function datesDecided(db: Db) {
  japow(db).capacity_limit = 12
  const id = datesSection(db, 'completed')
  Object.assign(japow(db), { chase_settings: { dates_pending: false, dates_section_id: id } })
  db.option_votes.push({ id: uid(610), option_id: uid(601), user_id: P.nora, rank: null, created_at: at(-10) })
}
function shareSheetBefore() {
  return async ({ page }: Ctx) => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'share', { configurable: true, value: async () => undefined }))
  }
}
async function movePlanItem(c: Ctx) {
  await sheet(c)
  await press(c, 'Edit')
  await sheet(c)
  await dialog(c.page).getByLabel(/^Start/).first().fill('20:30')
  await press(c, /^Save/)
}
/** Freezes with "Everyone pays back who paid for them", then a payment off that list arrives. */
async function payBack(c: Ctx) {
  await freezeStep(c)
  await tap(c, 'Everyone pays back', dialog(c.page).getByRole('radio', { name: /Everyone pays back/ }))
  await press(c, 'Freeze balances')
  await expect(c.page.getByRole('dialog', { name: 'Freeze balances?' })).toHaveCount(0)
  c.steps.push('Marcus says he paid Olivia instead, and the page is opened again')
  c.mock.db.settlements.push(payment('w-off-list', P.marcus, P.olivia, 60))
  await c.page.goto(`/${D.japow}/money`)
  await idle(c.page)
}

const hardMoney = (state: string): NonNullable<Step['before']> => ({ mock }) => {
  simpleMoney(mock.db)
  HARD[state](mock.db)
}
/** Nobody owes anybody anything, and Priya has sent Olivia £40.00. */
const noDebt: NonNullable<Step['before']> = ({ mock }) => {
  simpleMoney(mock.db, [])
  mock.db.settlements.push(payment('w-nodebt', P.priya, P.olivia, 40))
}
const statementSheet = async (c: Ctx) => {
  await settleUp(c)
  await open(c, 'My statement')
}
const longPreview: NonNullable<Step['before']> = ({ mock }) => preview(mock, { capacity: 8, places_left: 2, is_full: false, reply_by: '2027-01-13', organizer_message: LONG_MESSAGE })
const readMore = async (c: Ctx) => {
  await onPage(c, 'Read more')
  await into(c, /work out a fair share/)
}
/** A conversation whose last answer is one card waiting to be confirmed. */
function askCard(db: Db, user: string, kind: string, params: Row, basis: Row = {}) {
  const turn = uid(96)
  const msg = (n: number, role: string, content: string) => ({ id: uid(97 + n), trip_id: D.japow, role, content, user_id: user, thread_user_id: user, turn_id: turn, metadata: null, actions_executed: null, had_write_actions: false, created_at: at(-0.01 + n / 10000) })
  db.trip_chat_messages.push(msg(0, 'user', 'Please do that for me'), msg(1, 'assistant', 'Nothing is sent until you confirm it.'))
  db.chat_actions.push({ id: uid(99), trip_id: D.japow, user_id: user, turn_id: turn, message_id: uid(98), kind, params, preview: {}, basis, requires: 'review', status: 'proposed', result: null, error: null, edited: false, created_at: at(-0.009), expires_at: at(1), started_at: null, finished_at: null })
}
const openAsk = async (c: Ctx) => {
  await onPage(c, 'Ask the assistant')
  await expect(c.page.getByTestId('action-card')).toBeVisible()
  await idle(c.page)
}
/** The summit hut lunch, with 1,870 yen of service that is on no item. */
const withService: NonNullable<Step['before']> = ({ mock }) => {
  const e = mock.db.expenses.find((x) => x.id === D.expPendingClaim)!
  const rate = Number(e.base_currency_amount) / Number(e.amount)
  Object.assign(e, { amount: 20570, base_currency_amount: Math.round(20570 * rate * 100) / 100 })
}
const takeBackStep = async (c: Ctx) => {
  await onPage(c, 'Withdraw offer')
  await expect(c.page.getByRole('dialog', { name: /^Take the offer back from/ })).toBeVisible()
}

/** Fix round 2: how to get to each of its entries. */
const A_MINUTE_ON = '2027-01-25T09:13:05.000Z'
const ROUND_TWO: Record<string, Step> = {
  'three-money-olivia': { before: hardMoney('three') },
  'three-settle-up-olivia': { before: hardMoney('three'), act: settleUp },
  'three-today-olivia': { before: hardMoney('three') },
  'three-settle-up-marcus': {
    before: hardMoney('three'),
    act: async (c) => {
      await tap(c, 'Settle up', c.page.getByRole('button', { name: /^(Open Settle up|Settle up$)/ }))
      await sheet(c)
    },
  },
  'nodebt-money-priya': { before: noDebt },
  'nodebt-money-olivia': { before: noDebt },
  'nodebt-sum-priya': { before: noDebt, act: (c) => open(c, /How this adds up/) },
  'nodebt-sum-olivia': { before: noDebt, act: (c) => open(c, /How this adds up/) },
  'waiting-settle-up-olivia': { before: hardMoney('waiting'), act: settleUp },
  'statement-csv-olivia': { before: hardMoney('too-much'), act: statementSheet },
  'settle-methods-scrolled-priya': {
    before: payHandles,
    act: async (c) => {
      await settleUp(c)
      await into(c, /PayPal/i)
    },
  },
  'offer-today-tokyo': { before: ({ mock }) => offered(mock) },
  'offer-sheet-tokyo': { before: ({ mock }) => offered(mock), act: async (c) => { await onPage(c, /^A place is offered to you/); await sheet(c) } },
  'offer-today-take': { before: ({ mock }) => offered(mock), act: async (c) => { await onPage(c, 'Take the place'); await sheet(c) } },
  'offer-takeback-step': { before: ({ mock }) => offered(mock), act: takeBackStep },
  'offer-takeback-taken': {
    before: ({ mock }) => offered(mock),
    act: async (c) => {
      await takeBackStep(c)
      c.steps.push('Tom takes the place meanwhile')
      tp(c.mock.db, P.tom, { confirmation_status: 'confirmed', waitlist_offer_expires_at: null })
      await press(c, 'Take it back')
      await see(c, /just taken the place/)
    },
  },
  'undecided-plan': { before: ({ mock }) => datesAsked(mock.db), act: (c) => planLens(c, 'Days') },
  'undecided-money': { before: ({ mock }) => datesAsked(mock.db) },
  'undecided-people': { before: ({ mock }) => datesAsked(mock.db) },
  'undecided-join': { before: ({ mock }) => preview(mock, { dates_pending: true }) },
  'undecided-reply': { before: ({ mock }) => datesAsked(mock.db), act: sheet },
  'receipt-link-deadline': { act: async (c) => { await onPage(c, 'How sharing works'); await into(c, /your time \(/) } },
  'offline-saved-people': { act: async (c) => { await see(c, 'Priya'); await reopen(c, { clockOn: A_MINUTE_ON }); await see(c, /saved copy/) } },
  'join-long-folded-664': { before: longPreview },
  'join-long-folded-568': { before: longPreview },
  'join-long-open-844': { before: longPreview, act: readMore },
  'join-long-open-664': { before: longPreview, act: readMore },
  'join-long-open-568': { before: longPreview, act: readMore },
  'travel-you-arrive': { before: ({ mock }) => void (japow(mock.db).status = 'booked_awaiting_departure', travel(mock.db, P.priya, '2027-01-23', '09:15:00')) },
  'travel-before-moved-start': { before: ({ mock }) => void travel(mock.db, P.priya, '2027-01-09', '09:15:00') },
  'message-remind-private': { before: shareSheetBefore(), act: (c) => remind(c, 'Priya') },
  'message-group-private': {
    act: async (c) => {
      await consoleView(c, /By item/)
      await tap(c, 'the passport to-do', button(dialog(c.page), /passport number/))
      await press(c, 'One message to the group')
      await sheet(c)
    },
  },
  'people-sheet-owes': { act: (c) => person(c, 'Priya') },
  'organise-finished-to-pay': { act: async (c) => { await consoleView(c, /By item/); await into(c, /something to pay/) } },
  'profile-emails-no-trips': { before: ({ mock }) => missing(mock, 'get_my_profile'), act: sheet },
  'admin-one-to-check': {
    before: ({ mock }) => reply(mock, 'rpc/admin_health', { generated_at: at(0), checks: [{ key: 'emails', title: 'Email delivery', status: 'amber', summary: '2 emails bounced in the last 7 days.', todo: 'Check the address on the profile.', details: {} }, { key: 'storage', title: 'Receipt storage', status: 'green', summary: '38 MB of 1 GB used.', todo: 'Nothing to do.', details: {} }] }),
  },
  'sign-up-had-account': {
    before: ({ mock }) => {
      signup(mock)
      mock.currentUserId = P.nora
      const session = sessionFor(mock.user())
      Object.assign(session.user, { email_confirmed_at: at(-30), last_sign_in_at: at(0) })
      reply(mock, 'auth/v1/verify', session)
      reply(mock, 'rpc/join_trip_via_link', { trip_id: D.japow })
    },
    act: async (c) => {
      await c.page.getByLabel(/^Email/).fill('nora@example.test')
      await c.page.getByLabel(/^First name/).fill('Nora')
      await c.page.getByLabel(/^Last name/).fill('Sample')
      await onPage(c, 'Send my code')
      await c.page.getByRole('textbox', { name: '6-digit code' }).fill('123456')
      await onPage(c, 'Verify and create my account')
      await see(c, /You already had an account/)
    },
  },
  'ask-what-you-had': {
    before: ({ mock }) => {
      const line = mock.db.expense_line_items.find((l) => l.expense_id === D.expPendingClaim && l.name_english === 'Gyoza plate')!
      askCard(mock.db, P.priya, 'claim_items', { expense_id: D.expPendingClaim, lines: [{ line_item_id: line.id, quantity: 1 }] })
    },
    act: openAsk,
  },
  'ask-reply-so-far': {
    before: ({ mock }) => {
      japow(mock.db).capacity_limit = 12
      askCard(mock.db, P.nora, 'rsvp', { answer: 'maybe', status: 'interested', user_id: P.nora, note: null }, { previous_status: 'pending' })
    },
    act: openAsk,
  },
  'claim-closed-early': { before: ({ mock }) => void Object.assign(mock.db.expenses.find((e) => e.id === D.expPendingClaim)!, { claims_closed_at: at(-0.1) }) },
  'money-part-picked': { before: withService, act: async (c) => { await openDays(c); await into(c, /of ¥[\d,]+ picked/) } },
  'money-read-part-picked': { before: withService, act: async (c) => { await sheet(c); await into(c, 'Service or rounding, on no item') } },
  'form-trip-date': { act: async (c) => { await add(c) } },
  'form-save-failed': {
    before: async ({ page }) => { await page.route('**/rest/v1/rpc/save_expense', (route) => route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: 'P0001', message: 'Something in this expense was refused.' }) })) },
    act: async (c) => { await add(c); await amount(c).fill('48'); await title(c).fill('Ramen'); await submit(c).click(); await see(c, "Couldn't save the expense") },
  },
  'form-scrolled-40': {
    act: async (c) => {
      await add(c)
      c.steps.push('scroll the sheet by 40px')
      await c.page.evaluate(() => {
        const d = [...document.querySelectorAll('[role="dialog"]')].pop()!
        for (const el of d.querySelectorAll('*')) if (/(auto|scroll)/.test(getComputedStyle(el).overflowY)) el.scrollTop = 40
      })
    },
  },
  'form-tapped-incomplete': { act: async (c) => { await add(c); c.steps.push('tap the filled button with nothing typed'); await submit(c).click(); await c.page.waitForTimeout(600) } },
  'note-server-failure': {
    before: async ({ page }) => { await page.route('**/rest/v1/trip_notes*', (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'XX000', message: 'internal error' }) }) : route.fallback())) },
    act: async (c) => { await postNote(c, 'Bring cash for the small places.'); await see(c, "Couldn't post note") },
  },
  'confirm-server-failure': {
    before: ({ mock }) => reply(mock, 'rpc/set_payment_status', { code: 'XX000', message: 'internal server error' }, 500),
    act: async (c) => {
      await onPage(c, 'Confirm received')
      await see(c, /Couldn.t confirm payment/)
    },
  },
  'good-to-have-320': { before: ({ mock }) => codes(mock), act: essentialsCard },
  'todos-was-due': { act: async (c) => { await sheet(c); await into(c, /Was due/) } },
  'decided-lost': {
    before: ({ mock }) => {
      const [first, second] = mock.db.options.filter((o) => o.section_id === D.qPass)
      Object.assign(mock.db.planning_sections.find((s) => s.id === D.qPass)!, { status: 'completed', voting_method: 'single', allow_multiple_selections: false })
      mock.db.option_votes = mock.db.option_votes.filter((v) => v.option_id !== first.id && v.option_id !== second.id)
      for (const [i, user_id, option_id] of [[0, P.olivia, first.id], [1, P.marcus, first.id], [2, P.alex, first.id], [3, P.priya, second.id]] as const) mock.db.option_votes.push({ id: uid(620 + i), option_id, user_id, rank: null, created_at: at(-10) })
    },
    act: async (c) => see(c, /The group chose/),
  },
}
Object.assign(STEPS, ROUND_TWO)

/** Guided backcountry day as a question each person answers for themselves, with nothing of Priya's on it yet. */
const ownChoice: NonNullable<Step['before']> = ({ mock }) => {
  const options = new Set(mock.db.options.filter((o) => o.section_id === D.qGuide).map((o) => o.id))
  const section = mock.db.planning_sections.find((s) => s.id === D.qGuide)!
  Object.assign(section, { metadata: { ...(section.metadata as Row | null), decision_shape: 'personal' }, allow_multiple_selections: true })
  mock.db.option_votes = mock.db.option_votes.filter((v) => !options.has(v.option_id))
  mock.db.selections = mock.db.selections.filter((v) => !options.has(v.option_id))
}
const signUpRefused = (hint: string, confirmedDaysAgo: number, says: string): Step => ({
  before: ({ mock }) => {
    signup(mock)
    mock.currentUserId = P.nora
    const session = sessionFor(mock.user())
    Object.assign(session.user, { email_confirmed_at: at(-confirmedDaysAgo), last_sign_in_at: at(0) })
    reply(mock, 'auth/v1/verify', session)
    reply(mock, 'rpc/join_trip_via_link', { code: 'P0001', message: hint, hint }, 400)
  },
  act: async (c) => {
    await c.page.getByLabel(/^Email/).fill('nora@example.test')
    await c.page.getByLabel(/^First name/).fill('Nora')
    await c.page.getByLabel(/^Last name/).fill('Sample')
    await onPage(c, 'Send my code')
    await c.page.getByRole('textbox', { name: '6-digit code' }).fill('123456')
    await onPage(c, 'Verify and create my account')
    await see(c, says)
  },
})
Object.assign(STEPS, {
  'today-held-during': { before: hardMoney('too-much') },
  'today-held-after': { before: hardMoney('too-much') },
  'money-held-spending': { before: hardMoney('too-much'), act: async (c) => { await open(c, /How this adds up/); await press(c, /By category and day/); await into(c, /would go back/i) } },
  'freeze-step-held': { before: hardMoney('too-much'), act: freezeStep },
  'settle-held-frozen': {
    before: (ctx) => {
      // Frozen with the one payment the sums listed: Olivia would send back £50.00, and it waits for her to confirm Priya's money.
      void hardMoney('too-much')(ctx)
      const { db } = ctx.mock
      db.settlements.push(payment('w-listed', P.olivia, P.priya, 50, 'suggested'))
      const name = (id: string) => who(db, id).full_name as string
      Object.assign(japow(db), {
        settlement_snapshot: { fewest: true, transactions: [{ from: P.olivia, to: P.priya, fromName: name(P.olivia), toName: name(P.priya), amount: 50, settled: false }], balances: [{ userId: P.olivia, name: name(P.olivia), netBalance: -50 }, { userId: P.priya, name: name(P.priya), netBalance: 50 }], created_at: at(-1) },
        settlement_snapshot_at: at(-1),
        settlement_snapshot_by: P.olivia,
      })
    },
    act: async (c) => {
      await settleUp(c)
      await into(c, /Waits for Olivia to confirm/)
    },
  },
  'settle-frozen-money-after-list': {
    before: ({ mock }) => {
      simpleMoney(mock.db)
      const { db } = mock
      const name = (id: string) => who(db, id).full_name as string
      // the list was made a day ago: Priya pays Olivia £100.00; Marcus's money came after it
      db.settlements.push({ ...payment('w-list', P.priya, P.olivia, 100, 'suggested'), recorded_adhoc: false, created_at: at(-1) }, payment('w-later', P.marcus, P.priya, 40))
      Object.assign(japow(db), {
        settlement_snapshot: { fewest: true, transactions: [{ from: P.priya, to: P.olivia, fromName: name(P.priya), toName: name(P.olivia), amount: 100, settled: false }], balances: [], created_at: at(-1) },
        settlement_snapshot_at: at(-1),
        settlement_snapshot_by: P.olivia,
      })
    },
    act: async (c) => { await settleUp(c); await into(c, /Pay what.s listed as it is/) },
  },
  'settle-take-one-off-three': {
    before: ({ mock }) => {
      simpleMoney(mock.db)
      HARD.three(mock.db)
    },
    act: async (c) => { await settleUp(c); await onPage(c, 'Take one off'); await into(c, /The other two stay/) },
  },
  'settle-reminder-no-details': {
    before: ({ mock }) => reply(mock, 'rpc/get_payees', { message: 'down' }, 500),
    act: async (c) => { await settleUp(c); await into(c, /Couldn.t load your payment details/) },
  },
  'leave-held-receiver': {
    before: (ctx) => {
      void hardMoney('too-much')(ctx)
      ctx.mock.db.settlements.push(payment('w-listed', P.olivia, P.priya, 50, 'suggested'))
      reply(ctx.mock, 'rpc/trip_leave_check', { can_leave: false, blockers: [{ code: 'open_payment', direction: 'receive', status: 'suggested', other_name: 'Olivia', amount: 50, currency: 'GBP' }] })
    },
    act: async (c) => { await openMenu(c, 'Leave trip'); await into(c, /Ask Olivia to confirm it/) },
  },
  'profile-delete-held': {
    before: ({ mock }) => {
      reply(mock, 'rpc/account_deletion_check', { can_delete: false, blockers: [{ kind: 'balance', trip_id: D.japow, trip_name: 'Japow 2027', amount_minor: -5000, currency: 'GBP' }] })
      // she owes only because Priya says they sent her money she has not confirmed: the app reads that from the trip itself
      mock.db.expenses = mock.db.expenses.filter((e) => e.trip_id !== D.japow)
      mock.db.settlement_carryovers = []
      mock.db.settlements = [...mock.db.settlements.filter((s) => s.trip_id !== D.japow), payment('w-account', P.priya, P.olivia, 50, 'marked_paid')]
    },
    act: async (c) => { await onPage(c, /Delete my account/); await sheet(c); await into(c, /Confirm the payment/) },
  },
  'answer-own-tick-first': { before: ownChoice, act: async (c) => { await sheet(c); await press(c, 'Save my answer'); await into(c, 'Tick what you want first.') } },
  'answer-own-saved': {
    before: ownChoice,
    act: async (c) => {
      await sheet(c)
      await dialog(c.page).getByRole('checkbox').first().check()
      await press(c, 'Save my answer')
      await into(c, 'Saved. Change something to save again.')
    },
  },
  'sign-up-refused-existing': signUpRefused('revoked', 30, 'You’re signed in'),
  'sign-up-refused-new': signUpRefused('used_up', 0, 'Your account is ready'),
} satisfies Record<string, Step>)

export function wantedScreens(): Screen[] {
  return WANTED.flatMap((w, i) => {
    if (w.impossible) return []
    const step = w.id.startsWith('hard-') ? hard(w.id) : (STEPS[w.id] ?? {})
    const [screen, ...rest] = w.id.split('-')
    return [{ nn: numberOf(i), screen, state: rest.join('-'), viewer: w.viewer, url: w.url, db: w.db, now: w.now, busy: w.busy, desktop: w.desktop, words: w.words, absent: w.absent, otherPlaces: w.otherPlaces, shows: w.shows ?? SHOWN[w.id], sameAs: w.sameAs, keepScroll: w.keepScroll, viewport: w.viewport, textSize: w.textSize, zone: w.zone, ...step }]
  })
}

/** Ids with no steps of their own are pictures of the address itself; a step with no entry is a mistake. */
export const ORPHAN_STEPS = () => Object.keys(STEPS).filter((id) => !WANTED.some((w) => w.id === id))
