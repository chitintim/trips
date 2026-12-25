/**
 * A balance carried off a frozen trip, read by each person involved (review 160 S2; RS report item 2). The rows after the carry are the database's own
 * (e2e/support/fixtures/frozenCarry.json, checked by supabase/tests/contract/frozenCarry.test.ts); the mock only hands them out.
 */
import type { Page } from '@playwright/test'
import carried from '../support/fixtures/frozenCarry.json' with { type: 'json' }
import { STORAGE_KEY } from '../support/env'
import { sessionFor, type MockBackend } from '../support/mock'
import { duringTrip, expect, ID, test } from '../support/test'

type Case = (typeof carried.cases)[number]
type Key = 'a' | 'b' | 'c' | 'd'
const WHO: Record<Key, string> = { a: ID.olive, b: ID.pat, c: ID.nora, d: ID.gina }

async function signInAs(page: Page, mock: MockBackend, id: string) {
  mock.currentUserId = id
  const session = sessionFor(mock.user())
  await page.addInitScript(
    ({ key, value }) => {
      if (window.sessionStorage.getItem('e2e-seeded')) return
      window.sessionStorage.setItem('e2e-seeded', '1')
      window.localStorage.setItem(key, value)
      window.sessionStorage.setItem('trips-redirect-prompted', '1')
    },
    { key: STORAGE_KEY, value: JSON.stringify(session) },
  )
}

const listedRow = (trip: string, [from, to, amount, status]: (string | number)[], n: number) => ({
  id: `00000000-0000-4000-9000-00000000fc0${n}`, trip_id: trip, from_user_id: WHO[from as Key], to_user_id: WHO[to as Key], amount,
  currency: 'GBP', status, notes: null, payment_method: null, recorded_adhoc: false, receipt_disputed_at: null, last_retracted_at: null, settled_at: new Date().toISOString(),
  created_at: new Date(Date.now() - 86_400_000).toISOString(), created_by: ID.olive,
})

/** "Harbour Settled", frozen with the case's list, and all four people on it and on the trip being planned. */
function frozenTrip(mock: MockBackend, c: Case) {
  const db = mock.db
  const by = WHO[c.by as Key]
  const template = db.expenses.find((e) => e.id === ID.expOld)!
  const split = db.expense_splits.find((s) => s.expense_id === ID.expOld)!
  db.expenses = [...db.expenses.filter((e) => e.trip_id !== ID.tripDone)]
  carried.expenses.forEach((e, i) => {
    const id = `00000000-0000-4000-9000-00000000fe0${i}`
    db.expenses.push({ ...template, id, paid_by: WHO[e.paid_by as Key], description: e.description, amount: e.amount, base_currency_amount: e.amount, participant_ids: [WHO[e.owes as Key]] })
    db.expense_splits.push({ ...split, id: `00000000-0000-4000-9000-00000000fd0${i}`, expense_id: id, user_id: WHO[e.owes as Key], amount: e.amount, base_currency_amount: e.amount })
  })
  const member = db.trip_participants[0]
  for (const trip of [ID.tripDone, ID.tripPlan]) {
    for (const id of Object.values(WHO)) {
      let row = db.trip_participants.find((p) => p.trip_id === trip && p.user_id === id)
      if (!row) db.trip_participants.push((row = { ...member, trip_id: trip, user_id: id }))
      Object.assign(row, { active: true, confirmation_status: 'confirmed', role: id === by ? 'organizer' : 'participant' })
    }
  }
  db.settlements = db.settlements.filter((s) => s.trip_id !== ID.tripDone)
  db.settlements.push(...c.listed_before.map((r, i) => listedRow(ID.tripDone, r, i)))
  const net = (k: Key) => carried.expenses.reduce((t, e) => t + (e.paid_by === k ? e.amount : 0) - (e.owes === k ? e.amount : 0), 0)
  const first = (k: Key) => db.users.find((u) => u.id === WHO[k])!.full_name
  const snapshot = {
    fewest: true,
    transactions: c.listed_before.map(([from, to, amount]) => ({ from: WHO[from as Key], to: WHO[to as Key], fromName: first(from as Key), toName: first(to as Key), amount, settled: false })),
    balances: (['a', 'b', 'c', 'd'] as Key[]).map((k) => ({ userId: WHO[k], name: first(k), netBalance: net(k) })),
    created_at: new Date().toISOString(),
  }
  Object.assign(db.trips.find((t) => t.id === ID.tripDone)!, { settlement_snapshot: snapshot, created_by: by })
}

/** What the database does when the balance is carried. */
function carry(mock: MockBackend, c: Case) {
  mock.db.settlements = mock.db.settlements.filter((s) => s.trip_id !== ID.tripDone)
  mock.db.settlements.push(...c.listed_after.map((r, i) => listedRow(ID.tripDone, r, i + 5)))
  mock.db.settlement_carryovers.push({
    id: '00000000-0000-4000-9000-00000000fc99', trip_id: ID.tripPlan, source_trip_id: ID.tripDone, from_user_id: WHO[c.carry.from as Key], to_user_id: WHO[c.carry.to as Key],
    amount: c.carry.amount, currency: 'GBP', created_by: WHO[c.by as Key], created_at: new Date().toISOString(),
  })
}

const text = async (where: ReturnType<Page['locator']>) => (await where.innerText()).replace(/\s+/g, ' ')
const settleSheet = async (page: Page, trip: string) => {
  await page.goto(`/${trip}/money`)
  await page.locator('main').getByRole('button', { name: /^(Open )?Settle up\b/ }).first().click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('button', { name: 'My payment details' })).toBeVisible()
  return sheet
}

/** What each person reads afterwards: the frozen trip's Money position, Settle up and Today, and Settle up on the trip the balance went to. */
type Reads = { money: string[]; settle: string[]; today: string[]; target: string[] }
const GONE = 'This is on another trip now. It gets paid there, not here.'
const EXPECTED: Record<string, Record<Key, Reads>> = {
  'a listed payment is carried': {
    a: { money: ['All square'], settle: ['All square', 'Pat Participant owes you', GONE], today: ['All square'], target: ["£50.00 of what you're owed is from another trip", 'Pat Participant owes you £50.00'] },
    b: { money: ['All square'], settle: ['All square', 'You owe Olive Organiser', GONE], today: ['All square'], target: ['£50.00 of what you owe is from another trip', 'You owe Olive Organiser £50.00'] },
    c: { money: ["You're owed £50.00"], settle: ['Gina Going pays you £50.00', 'Pat Participant owes Olive Organiser', GONE], today: ["You're owed £50.00"], target: ['Pat Participant owes Olive Organiser £50.00'] },
    d: { money: ['You owe £50.00 To Nora'], settle: ['pay Nora Noreply £50.00', GONE], today: ['You owe £50.00 to Nora'], target: ['Pat Participant owes Olive Organiser £50.00'] },
  },
  'a balance between two people who were not listed together': {
    a: { money: ["You're owed £50.00"], settle: ['Gina Going pays you £50.00', 'Pat Participant owes Nora Noreply', GONE], today: ["You're owed £50.00"], target: ['Pat Participant owes Nora Noreply £50.00'] },
    b: { money: ['All square'], settle: ['All square', 'You owe Nora Noreply', GONE], today: ['All square'], target: ['You pay Nora Noreply £50.00', 'You owe Nora Noreply £50.00'] },
    c: { money: ['All square'], settle: ['All square', 'Pat Participant owes you', GONE], today: ['All square'], target: ["£50.00 of what you're owed is from another trip", 'Pat Participant pays you £50.00'] },
    d: { money: ['You owe £50.00 To Olive'], settle: ['You pay Olive Organiser £50.00', GONE], today: ['You owe £50.00 to Olive'], target: ['Pat Participant owes Nora Noreply £50.00'] },
  },
}

for (const c of carried.cases) {
  for (const k of ['a', 'b', 'c', 'd'] as Key[]) {
    test(`${c.name}: what ${k} reads is true and agrees`, async ({ page, mock }) => {
      frozenTrip(mock, c)
      carry(mock, c)
      await signInAs(page, mock, WHO[k])
      const want = EXPECTED[c.name]![k]

      let sheet = await settleSheet(page, ID.tripDone)
      for (const line of want.settle) await expect.poll(() => text(sheet)).toContain(line)
      await expect(sheet).toContainText('Moved to another trip')
      await expect(sheet).not.toContainText('From other trips')
      // the listed payments of the frozen trip, as the database left them: the carried debt is in none of them
      const listed = c.listed_after.filter(([from, to]) => from === k || to === k)
      expect((await text(sheet)).match(/(pays you|You pay \w+ \w+) £/g)?.length ?? 0).toBe(listed.length)

      sheet = await settleSheet(page, ID.tripPlan)
      for (const line of want.target) await expect.poll(() => text(sheet)).toContain(line)

      await page.goto(`/${ID.tripDone}/money`)
      for (const line of want.money) await expect.poll(() => text(page.locator('main'))).toContain(line)
      await page.goto(`/${ID.tripDone}`)
      for (const line of want.today) await expect.poll(() => text(page.locator('main'))).toContain(line)
    })
  }
}

// The figures without the carried balance are wrong ("You're owed £50.00", with a Settle up button that goes again when the balance arrives, sometimes from
// under the finger already pressing it), so Money waits for them.
test('Money shows no figure and no button until the carried balances have been read', async ({ page, mock }) => {
  const c = carried.cases[0]!
  frozenTrip(mock, c)
  carry(mock, c)
  await signInAs(page, mock, WHO.a)
  let release = () => {}
  const held = new Promise<void>((done) => (release = done))
  await page.route(/\/rest\/v1\/settlement_carryovers/, async (route) => {
    await held
    await route.fallback()
  })
  const expensesRead = page.waitForResponse(/\/rest\/v1\/expenses/)
  await page.goto(`/${ID.tripDone}/money`)
  await (await expensesRead).finished()
  await expect(page.getByRole('heading', { level: 1, name: 'Harbour Settled' })).toBeVisible()
  // time for everything that has been answered to be drawn
  await page.waitForTimeout(1_000)
  await expect(page.locator('main')).not.toContainText('£50.00')
  await expect(page.locator('main').getByRole('button', { name: /Settle up/ })).toHaveCount(0)
  release()
  await expect(page.locator('main').getByRole('heading', { name: 'All square' })).toBeVisible()
  await expect(page.locator('main').getByRole('button', { name: /^Open Settle up/ })).toBeVisible()
})

// The same wait on Today and in "Record a payment". The read is three seconds late; the rest of the trip is answered at once.
const LATE = 3_000
async function lateCarry(page: Page) {
  const state = { landed: false }
  await page.route(/\/rest\/v1\/settlement_carryovers/, async (route) => {
    await new Promise((done) => setTimeout(done, LATE))
    state.landed = true
    await route.fallback()
  })
  return state
}
/** The trip has drawn and everything answered at once is on it, while the late read is still out. */
async function drawn(page: Page, trip: string, path = '') {
  const expenses = page.waitForResponse(/\/rest\/v1\/expenses/)
  await page.goto(`/${trip}${path}`)
  await (await expenses).finished()
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.waitForTimeout(1_000)
}
const WHERE_THEY_STAND = /You owe|You’re owed|You're owed|All square|You pay /

for (const [k, after] of [['a', 'All square'], ['d', 'You owe £50.00 to Nora']] as const) {
  test(`Today on a finished trip says nothing about ${k}'s money until the carried balances have been read`, async ({ page, mock }) => {
    const c = carried.cases[0]!
    frozenTrip(mock, c)
    carry(mock, c)
    await signInAs(page, mock, WHO[k])
    const late = await lateCarry(page)
    await drawn(page, ID.tripDone)
    const main = page.locator('main')
    await expect(main).not.toContainText(WHERE_THEY_STAND)
    await expect(main.getByRole('button', { name: /^(Open )?Settle up\b/ })).toHaveCount(0)
    expect(late.landed).toBe(false)
    await expect(page.getByTestId('settle-status-card')).toContainText(after)
  })
}

for (const when of ['before the trip', 'on the trip'] as const) {
  test(`Today ${when} gives no figure for where somebody stands until the carried balances have been read`, async ({ page, mock }) => {
    const c = carried.cases[0]!
    if (when === 'on the trip') await duringTrip(page, mock)
    frozenTrip(mock, c)
    carry(mock, c)
    await signInAs(page, mock, WHO.b)
    const late = await lateCarry(page)
    await drawn(page, ID.tripPlan)
    const main = page.locator('main')
    await expect(main).not.toContainText(WHERE_THEY_STAND)
    await expect(main.getByTestId('cost-figure')).toHaveCount(0)
    await expect(main.getByTestId('cost-pay')).toHaveCount(0)
    expect(late.landed).toBe(false)
    await expect(main).toContainText(when === 'on the trip' ? 'You owe £65.00 to Olive' : 'You owe £65.00. You can pay now')
  })
}

test('"Record a payment" is not offered before the carried balances have been read, and then suggests the amount with them in it', async ({ page, mock }) => {
  const c = carried.cases[0]!
  frozenTrip(mock, c)
  carry(mock, c)
  await signInAs(page, mock, WHO.b)
  const late = await lateCarry(page)
  await drawn(page, ID.tripPlan, '/money')
  await expect(page.locator('main').getByRole('button', { name: /Record a payment|Settle up/ })).toHaveCount(0)
  expect(late.landed).toBe(false)
  await page.locator('main').getByRole('button', { name: /^(Open )?Settle up\b/ }).first().click()
  await page.getByRole('dialog').getByRole('button', { name: /^Record a payment/ }).first().click()
  await expect(page.getByRole('dialog', { name: 'Record a payment' }).getByLabel('Amount (GBP)')).toHaveValue('65.00')
})

test('somebody who organises only the trip it would come to is told why it cannot be added, and is offered no button', async ({ page, mock }) => {
  const c = carried.cases[0]!
  frozenTrip(mock, c)
  // Olive still organises the trip being planned, not the frozen one
  Object.assign(mock.db.trip_participants.find((p) => p.trip_id === ID.tripDone && p.user_id === WHO.a)!, { role: 'participant' })
  Object.assign(mock.db.trips.find((t) => t.id === ID.tripDone)!, { created_by: WHO.c })
  await signInAs(page, mock, WHO.a)
  const sheet = await settleSheet(page, ID.tripPlan)
  await sheet.getByRole('button', { name: 'Not settled on other trips' }).click()
  await expect(sheet).toContainText('Balances on Harbour Settled are frozen, so only an organiser of both trips can add this.')
  await expect(sheet.getByRole('button', { name: 'Add to this trip' })).toHaveCount(0)
})

test('somebody who organises both trips is offered a listed payment on the frozen one, and adding it leaves the list the database keeps', async ({ page, mock }) => {
  const c = carried.cases[0]!
  frozenTrip(mock, c)
  mock.override({
    match: (target) => {
      if (target !== 'rpc/add_settlement_carryover') return false
      carry(mock, c)
      return true
    },
    body: '00000000-0000-4000-9000-00000000fc99',
  })
  await signInAs(page, mock, WHO.a)
  const sheet = await settleSheet(page, ID.tripPlan)
  await sheet.getByRole('button', { name: 'Not settled on other trips' }).click()
  await expect(sheet).toContainText('Pat Participant owes you £50.00 from Harbour Settled')
  await sheet.getByRole('button', { name: 'Add to this trip' }).click()
  await expect.poll(() => mock.writesTo('rpc/add_settlement_carryover').map((w) => w.body)).toEqual([
    { p_trip_id: ID.tripPlan, p_source_trip_id: ID.tripDone, p_from_user_id: WHO.b, p_to_user_id: WHO.a, p_amount: 50, p_currency: 'GBP' },
  ])
  await expect.poll(() => text(sheet)).toContain("£50.00 of what you're owed is from another trip")
  await expect(sheet.getByRole('button', { name: 'Add to this trip' })).toHaveCount(0)
})
