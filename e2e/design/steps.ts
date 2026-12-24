/** The hands of the capture: what screens.ts and states.ts do to get to a screen. */
import type { Locator, Page } from '@playwright/test'
import { tripMenuItem } from '../support/app'
import { expect } from '../support/test'
import { D, P, at } from '../support/fixtures/design/db'
import type { Ctx } from './screens'

export const J = `/${D.japow}`
export const dialog = (page: Page) => page.getByRole('dialog').last()

export async function idle(page: Page) {
  await page.waitForLoadState('networkidle')
}
export async function tap(ctx: Ctx, what: string, target: Locator) {
  ctx.steps.push(`tap ${what}`)
  await target.filter({ visible: true }).first().click()
  await ctx.page.waitForTimeout(150)
}
export const button = (scope: Page | Locator, name: string | RegExp) => scope.getByRole('button', { name })
/** Is one of these on the page now? (The page has settled when a step asks.) */
export const shown = async (target: Locator) => (await target.filter({ visible: true }).count()) > 0
/** A segment of a segmented control. */
export const choice = (scope: Page | Locator, name: RegExp) => scope.getByRole('tab', { name })
/** The header's Ask button. */
export const askButton = (page: Page) => page.getByRole('button', { name: 'Ask the assistant', exact: true })
export async function sheet(ctx: Ctx) {
  await expect(dialog(ctx.page)).toBeVisible()
  await idle(ctx.page)
}
export async function hold(ctx: Ctx, target: string) {
  ctx.steps.push(`the backend holds ${target}`)
  ctx.mock.override({ match: (t) => t === target, delay: 45_000 })
}
export async function planLens(ctx: Ctx, name: string) {
  await tap(ctx, `${name} view`, choice(ctx.page, new RegExp(`^${name}`)))
  await idle(ctx.page)
}
export async function openMenu(ctx: Ctx, item?: string | RegExp) {
  await tap(ctx, 'the trip menu', button(ctx.page, 'Trip menu'))
  if (item) await tap(ctx, String(item), tripMenuItem(ctx.page, item))
}
/** The bottom bar's Add. */
export const addSlot = (page: Page) => page.getByRole('button', { name: 'Add', exact: true })
/** The list shows its days open, 20 expenses at a time: show them all. */
export async function openDays(ctx: Ctx) {
  await expect(ctx.page.getByRole('heading', { level: 3, name: /(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d/ }).first()).toBeVisible()
  await idle(ctx.page)
  const earlier = button(ctx.page, /Show earlier/)
  for (let i = 0; i < 5 && (await shown(earlier)); i++) await tap(ctx, 'Show earlier', earlier)
  await ctx.page.evaluate(() => window.scrollTo(0, 0))
}
/** A row opens the expense to read. */
export async function openExpense(ctx: Ctx, title: string) {
  await openDays(ctx)
  await tap(ctx, `the row "${title}"`, button(ctx.page, new RegExp(title)))
  await sheet(ctx)
}
/** The form: "Edit" on the read view, where there is one (an archived or frozen trip has none, and reads). */
export async function editExpense(ctx: Ctx, title: string) {
  await openExpense(ctx, title)
  const edit = button(dialog(ctx.page), 'Edit')
  if (await shown(edit)) {
    await tap(ctx, 'Edit', edit)
    await sheet(ctx)
  }
}
export async function addByHand(ctx: Ctx) {
  await tap(ctx, 'Add expense', button(ctx.page, 'Add expense'))
  await expect(ctx.page.getByRole('textbox', { name: 'Amount' })).toBeVisible()
  await idle(ctx.page)
}
export async function fillYen(ctx: Ctx) {
  ctx.steps.push('choose JPY, type 18400 and a description')
  const d = dialog(ctx.page)
  await ctx.page.getByRole('button', { name: 'Currency: GBP' }).click()
  await ctx.page.getByRole('button', { name: 'JPY', exact: true }).click()
  await d.getByRole('textbox', { name: 'Amount' }).fill('18400')
  await d.getByRole('textbox', { name: 'What was it for?' }).fill('Dinner for the whole villa')
  await idle(ctx.page)
  await expect(d.getByText(/= ?£|≈ ?£/).first()).toBeVisible()
}
export function scanned() {
  const items = [
    ['Sashimi platter', '刺身盛り合わせ', 2, 3800],
    ['Grilled black cod with saikyo miso', '銀鱈の西京焼き', 3, 2400],
    ['Rice', 'ご飯', 8, 300],
    ['Draft beer', '生ビール', 9, 700],
  ] as const
  return {
    vendor_name: 'Uoharu Seafood Izakaya',
    receipt_date: at(-1).slice(0, 10),
    currency: 'JPY',
    expense_category: 'food',
    vat_inclusive: true,
    subtotal: 23500,
    total: 23500,
    line_items: items.map(([en, jp, quantity, unit], i) => ({ line_number: i + 1, name_original: jp, name_english: en, quantity, unit_price: unit, subtotal: quantity * unit, tax_amount: 0, service_amount: 0, total_amount: quantity * unit })),
    total_matches: true,
    overall_confidence: 0.93,
    review_lines: [],
  }
}

/** Settle up, from the button on Money. */
export async function settleUp(ctx: Ctx) {
  await tap(ctx, 'Settle up', ctx.page.getByRole('button', { name: 'Settle up', exact: true }))
  await sheet(ctx)
}
/** The dinner question, in its own sheet. */
export async function dinnerQuestion(ctx: Ctx) {
  await planLens(ctx, 'Questions')
  await tap(ctx, 'the dinner question', button(ctx.page, /^Where should the big Saturday dinner/))
  await sheet(ctx)
}
/** Profile, from the trip menu. */
export async function profile(ctx: Ctx) {
  await openMenu(ctx, 'Profile')
  await sheet(ctx)
}
/** Every person on the trip can be paid with a pay app, so Settle up shows its pay buttons. */
export function payHandles({ mock }: Ctx) {
  mock.db.payment_handles = mock.db.users.map((u) => ({ user_id: u.id, handles: { monzo: String(u.first_name).toLowerCase().replace(/[^a-z]/g, '') || 'friend', paypal: 'ExampleName' }, added_at: at(-90), changed_at: at(-40) }))
}
/** One invitation of each kind, as the site admin's list reads them. */
export function invitationRows() {
  const row = (n: number, code: string, extra: Record<string, unknown>) => ({
    invitation_id: `invitation-${n}`,
    code,
    trip_id: D.japow,
    status: 'active',
    max_uses: 30,
    current_uses: 0,
    expires_at: at(14),
    invitation_created_at: at(-3 - n),
    used_at: null,
    account_user_id: null,
    account_full_name: null,
    account_email: null,
    account_created_at: null,
    account_email_confirmed_at: null,
    account_last_sign_in_at: null,
    ...extra,
  })
  const account = (user: string, name: string, email: string) => ({ account_user_id: user, account_full_name: name, account_email: email, account_created_at: at(-9), used_at: at(-9), current_uses: 1 })
  return [
    row(1, 'JAPOW-NEW-1', {}),
    row(2, 'JAPOW-WAIT-2', { status: 'pending_verification' }),
    row(3, 'JAPOW-DONE-3', { status: 'completed', ...account(P.alex, 'Alexander Featherstonehaugh-Cholmondeley', 'alexander.featherstonehaugh@example.test'), account_email_confirmed_at: at(-9), account_last_sign_in_at: at(-1) }),
    row(4, 'JAPOW-OLD-4', { expires_at: at(-2) }),
  ]
}
export const answer = (ctx: Ctx, target: string, body: unknown) => ctx.mock.override({ match: (t) => t === target, body })

