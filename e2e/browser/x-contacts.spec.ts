/**
 * Who sees contact details (W4). The mock returns every column whatever is asked for, so this file makes it behave like the database after the `users` column
 * lockdown: a direct read of anything beyond the seven readable columns is refused, the person embedded beside a row carries only those, and somebody who has left
 * is not embedded at all. Then every page is opened, and what the browser was sent about other people is written down.
 */
import type { BrowserContext, Page, Route } from '@playwright/test'
import { test, expect, signIn, ID } from '../support/test'
import { openTripMenuItem } from '../support/app'
import type { MockBackend } from '../support/mock'

const READABLE = ['id', 'full_name', 'first_name', 'last_name', 'avatar_url', 'avatar_data', 'deleted_at']
const PRIVATE = ['email', 'payment_details', 'role', 'time_zone', 'email_notifications_enabled', 'personal_emails_enabled', 'is_test']
const T = `/${ID.tripPlan}`

interface Seen {
  refused: string[]
  /** "where: column" for every private column of somebody else that reached the browser. */
  received: Set<string>
  page: string
}

type Json = unknown

/** The columns asked of `users`, directly or embedded, anywhere in a select string. */
function userColumns(table: string, select: string): string[] {
  if (table === 'users') return (select || '*').split(',')
  const out: string[] = []
  for (const m of select.matchAll(/(?:\busers(?:!\w+)?|\b(?:user|payer)\s*:\s*\w+(?:!\w+)?)\s*\(([^()]*)\)/g)) out.push(...m[1].split(','))
  return out
}

async function lockDown(context: BrowserContext, mock: MockBackend): Promise<Seen> {
  const seen: Seen = { refused: [], received: new Set(), page: '' }
  const left = () => new Set((mock.db.trip_participants ?? []).filter((p) => p.active === false).map((p) => p.user_id as string))

  /** What the database would send: embedded people cut to the readable columns, and nobody at all for somebody who has left. */
  const cut = (value: Json, direct: boolean): Json => {
    if (Array.isArray(value)) return value.map((v) => cut(v, direct))
    if (!value || typeof value !== 'object') return value
    const row = value as Record<string, unknown>
    if ('full_name' in row && 'email' in row) {
      if (!direct && left().has(row.id as string)) return null
      return Object.fromEntries(Object.entries(row).filter(([k]) => READABLE.includes(k)))
    }
    return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, cut(v, false)]))
  }

  const note = (where: string, value: Json) => {
    if (Array.isArray(value)) return value.forEach((v) => note(where, v))
    if (!value || typeof value !== 'object') return
    const row = value as Record<string, unknown>
    const whose = (row.user_id ?? row.id) as string | undefined
    for (const [k, v] of Object.entries(row)) {
      if (v === null || v === undefined) continue
      // a role on a trip (organiser, participant) is not the site role
      const siteRole = k === 'role' && (v === 'admin' || v === 'user')
      if (whose && whose !== mock.currentUserId && mock.db.users.some((u) => u.id === whose) && (k === 'role' ? siteRole : PRIVATE.includes(k) || k === 'handles'))
        seen.received.add(`${seen.page} | ${where}: ${k}`)
      note(where, v)
    }
  }

  await context.route(/\/rest\/v1\//, async (route: Route) => {
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fallback()
    const url = new URL(request.url())
    const target = url.pathname.replace('/rest/v1/', '')
    const rpc = target.startsWith('rpc/')
    if (!rpc && (request.method() === 'GET' || request.method() === 'HEAD')) {
      const bad = userColumns(target, url.searchParams.get('select') ?? '').map((c) => c.trim()).filter((c) => c && !READABLE.includes(c))
      if (bad.length) {
        seen.refused.push(`${target}: ${bad.join(', ')}`)
        return route.fulfill({ status: 403, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ code: '42501', message: 'permission denied for table users' }) })
      }
    }
    await mock.handle({
      request: () => request,
      abort: (code?: string) => route.abort(code),
      fallback: () => route.fallback(),
      fulfill: async (options: Parameters<Route['fulfill']>[0]) => {
        let body = options?.body
        if (typeof body === 'string' && body) {
          let data = JSON.parse(body) as Json
          if (!rpc) data = cut(data, target === 'users')
          note(target, data)
          body = JSON.stringify(data)
        }
        return route.fulfill({ ...options, body })
      },
    } as unknown as Route)
  })
  return seen
}

const preview = (mock: MockBackend) =>
  mock.override({
    match: (t) => t === 'rpc/get_invitation_preview',
    body: [{ trip_name: 'Alpine Planning', location: 'Niseko', start_date: '2027-02-01', end_date: '2027-02-08', accent_seed: ID.tripPlan, confirmed_count: 3, organizer_first_name: 'Olive', organizer_message: '**Bring** your [passport](https://example.test/p)' }],
  })

/** Nothing on the screen says it failed. */
async function fine(page: Page, seen: Seen) {
  await page.waitForLoadState('networkidle')
  await expect(page.getByText(/couldn't|could not|something went wrong/i)).toHaveCount(0)
  expect(seen.refused, seen.page).toEqual([])
}

/** WebKit reports a request that the next `goto` cut off as an "access control" page error. */
const faults = (errors: string[]) => errors.filter((e) => !e.includes('due to access control checks'))

async function openEverything(page: Page, mock: MockBackend, seen: Seen) {
  const visit = async (name: string, path: string, shows: RegExp) => {
    seen.page = name
    await page.goto(path)
    await expect(page.getByText(shows).first()).toBeVisible()
    await fine(page, seen)
  }
  await visit('Your trips', '/', /Alpine Planning/)
  await visit('Trip', T, /Alpine Planning/)
  await visit('Money', `${T}/money`, /Airport taxi/)
  seen.page = 'Settle up'
  await page.getByRole('button', { name: 'Settle up', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Settle up' })).toBeVisible()
  await fine(page, seen)
  await visit('Plan', `${T}/plan`, /Alpine Planning/)
  await visit('People', `${T}/people`, /Gina/)
  seen.page = 'Profile'
  await page.goto(T)
  await openTripMenuItem(page, 'Profile')
  await expect(page.getByRole('button', { name: 'Download my data' })).toBeVisible()
  await fine(page, seen)
  preview(mock)
  // signed in and already on the trip: what joining means is not said
  await visit('Join page', '/join/ABCD1234', /You're already on this trip/)
  await expect(page.getByText('Bring your passport (https://example.test/p)')).toBeVisible()
}

test('with the columns locked, every page opens for a member and nothing private of anybody else reaches the browser', async ({ page, context, mock, problems }) => {
  await signIn(page, mock, 'participant')
  const seen = await lockDown(context, mock)
  await openEverything(page, mock, seen)
  console.log(`A MEMBER'S BROWSER RECEIVED, of others:\n${[...seen.received].sort().join('\n') || 'nothing private'}`)
  expect([...seen.received].filter((r) => !/get_payees: (handles|payment_details)/.test(r))).toEqual([])
  expect(faults(problems.pageErrors)).toEqual([])
})

test('with the columns locked, an organiser and site admin gets addresses only from the functions that decide', async ({ page, context, mock, problems }) => {
  await signIn(page, mock, 'organiser')
  const seen = await lockDown(context, mock)
  await openEverything(page, mock, seen)
  seen.page = 'Admin users'
  await page.goto('/admin?tab=users')
  await expect(page.getByText('pat@example.test').filter({ visible: true }).first()).toBeVisible()
  await fine(page, seen)
  console.log(`AN ORGANISER'S BROWSER RECEIVED, of others:\n${[...seen.received].sort().join('\n') || 'nothing private'}`)
  expect([...seen.received].filter((r) => !/(list_users_for_admin|get_trip_emails|get_payees)/.test(r))).toEqual([])
  expect(faults(problems.pageErrors)).toEqual([])
})

test('somebody who has left keeps their name on Money and Settle up', async ({ page, context, mock, problems }) => {
  await signIn(page, mock, 'participant')
  mock.db.trip_participants.find((p) => p.user_id === ID.olive && p.trip_id === ID.tripPlan)!.active = false
  const seen = await lockDown(context, mock)
  await page.goto(`${T}/money`)
  await expect(page.getByText('Welcome dinner')).toBeVisible()
  await expect(page.getByText(/Olive/).first()).toBeVisible()
  await expect(page.getByText(/Someone|Former member/)).toHaveCount(0)
  await page.getByRole('button', { name: 'Settle up', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Settle up' }).getByText(/Olive/).first()).toBeVisible()
  expect(seen.refused).toEqual([])
  expect(faults(problems.pageErrors)).toEqual([])
})

const missing = (mock: MockBackend, ...names: string[]) =>
  mock.override({ match: (t) => names.some((n) => t === `rpc/${n}`), status: 404, body: { code: 'PGRST202', message: 'Could not find the function in the schema cache' } })

test('on a database without the new functions the pages open and say what is not available', async ({ page, context, mock, problems }) => {
  await signIn(page, mock, 'organiser')
  const seen = await lockDown(context, mock)
  missing(mock, 'get_my_profile', 'get_payees', 'list_users_for_admin', 'get_trip_people', 'get_trip_emails', 'get_unplaced_people')
  await page.goto(T)
  await openTripMenuItem(page, 'Profile')
  await expect(page.getByText('olive@example.test')).toBeVisible()
  await page.getByRole('button', { name: /^Emails and reminders/ }).click()
  await expect(page.getByText("We can't show the main email switches just now. The ones for each trip below still work.")).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Time zone' })).toHaveCount(0)
  await page.goto('/admin')
  await expect(page.getByText("The admin pages aren't available just now.")).toBeVisible()
  await page.goto(`${T}/money`)
  await page.getByRole('button', { name: 'Settle up', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Settle up' })).toBeVisible()
  expect(mock.writes.filter((w) => w.target.startsWith('rest/users'))).toEqual([])
  expect(seen.refused).toEqual([])
  expect(faults(problems.pageErrors)).toEqual([])
})

test('"Reminders" changes the reminders alone, while the other switch was changed somewhere else', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  const me = mock.db.users.find((u) => u.id === ID.pat)!
  me.personal_emails_enabled = true
  mock.override({ match: (t) => t === 'rpc/set_email_choices', body: { reminders: false, personal: false } })
  await page.goto('/?profile=emails')
  const reminders = page.getByRole('checkbox', { name: /^Reminders One email a day at most, about 08:00\. Messages from organisers come in it\./ })
  await expect(reminders).toBeVisible()
  me.personal_emails_enabled = false // on another phone, while this sheet is open
  await reminders.click()
  await expect(page.getByText('Saved')).toBeVisible()
  expect(mock.writesTo('rpc/set_email_choices').map((w) => w.body)).toEqual([{ p_reminders: false }])
  expect(mock.writes.filter((w) => w.target === 'rest/users')).toEqual([])
})

test('after signing out from inside a trip the page says "Sign in", not "Welcome back"', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await page.goto(T)
  await openTripMenuItem(page, 'Profile')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await page.getByRole('dialog').last().getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  await expect(page.getByText('Welcome back')).toHaveCount(0)
})

test('at 320 the admin header keeps 8px between the things that can be tapped', async ({ page, mock }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await signIn(page, mock, 'organiser')
  await page.goto('/admin')
  await expect(page.getByRole('heading', { name: 'Admin' })).toBeVisible()
  const boxes = await page.locator('header').first().locator('a, button').evaluateAll((all) => all.filter((e) => e.getBoundingClientRect().height > 0).map((e) => e.getBoundingClientRect().toJSON()))
  expect(boxes.length).toBeGreaterThanOrEqual(3)
  for (const [i, a] of boxes.entries()) {
    for (const b of boxes.slice(i + 1)) {
      const apart = Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom)
      expect(apart).toBeGreaterThanOrEqual(8)
    }
  }
})
