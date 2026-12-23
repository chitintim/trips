/**
 * Every screen and state the design capture visits, and how to get there.
 *
 * The numbers are fixed, so pictures from before and after the redesign line up: where a screen has gone, its number shows what took over. The steps
 * know the redesigned screens only; the pictures of the old ones were taken before them.
 */
import type { Locator, Page } from '@playwright/test'
import { tripMenuItem } from '../support/app'
import { expect } from '../support/test'
import { RECEIPT_PNG, type MockBackend } from '../support/mock'
import { CLAIM_CODE_DESIGN, D, P, addChatThread, addOpenTrip, at } from '../support/fixtures/design/db'

export type Viewer = 'organiser' | 'participant' | 'newcomer' | 'emptyuser' | 'anonymous'
export const VIEWER_ID: Record<Exclude<Viewer, 'anonymous'>, string> = { organiser: P.olivia, participant: P.priya, newcomer: P.nora, emptyuser: P.zed }

export interface Ctx {
  page: Page
  mock: MockBackend
  steps: string[]
}

export interface Screen {
  nn: number
  screen: string
  state: string
  viewer: Viewer
  url: string
  desktop?: boolean
  /** The browser clock, when not the usual one. */
  now?: string
  /** 'during': the Japow trip under way (makeDesignDb({ stage: 'during' })), with its own clock. */
  db?: 'during'
  /** Do not wait for the network to settle (a request is being held). */
  busy?: boolean
  /** Controls that may be below a fold but must be there and reachable by scrolling: the capture fails if one is not. */
  reachable?: RegExp[]
  before?: (ctx: Ctx) => void | Promise<void>
  act?: (ctx: Ctx) => Promise<void>
}

const J = `/${D.japow}`
const dialog = (page: Page) => page.getByRole('dialog').last()

async function idle(page: Page) {
  await page.waitForLoadState('networkidle')
}
async function tap(ctx: Ctx, what: string, target: Locator) {
  ctx.steps.push(`tap ${what}`)
  await target.filter({ visible: true }).first().click()
  await ctx.page.waitForTimeout(150)
}
const button = (scope: Page | Locator, name: string | RegExp) => scope.getByRole('button', { name })
/** Is one of these on the page now? (The page has settled when a step asks.) */
const shown = async (target: Locator) => (await target.filter({ visible: true }).count()) > 0
/** A segment of a segmented control. */
const choice = (scope: Page | Locator, name: RegExp) => scope.getByRole('tab', { name })
/** The header's Ask button. */
const askButton = (page: Page) => page.getByRole('button', { name: 'Ask the assistant', exact: true })
async function sheet(ctx: Ctx) {
  await expect(dialog(ctx.page)).toBeVisible()
  await idle(ctx.page)
}
async function hold(ctx: Ctx, target: string) {
  ctx.steps.push(`the backend holds ${target}`)
  ctx.mock.override({ match: (t) => t === target, delay: 45_000 })
}
async function planLens(ctx: Ctx, name: string) {
  await tap(ctx, `${name} view`, choice(ctx.page, new RegExp(`^${name}`)))
  await idle(ctx.page)
}
async function openMenu(ctx: Ctx, item?: string | RegExp) {
  await tap(ctx, 'the trip menu', button(ctx.page, 'Trip menu'))
  if (item) await tap(ctx, String(item), tripMenuItem(ctx.page, item))
}
/** The bottom bar's Add. */
const addSlot = (page: Page) => page.getByRole('button', { name: 'Add', exact: true })
/** The list shows its days open, 20 expenses at a time: show them all. */
async function openDays(ctx: Ctx) {
  await expect(ctx.page.getByRole('heading', { level: 3, name: /(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d/ }).first()).toBeVisible()
  await idle(ctx.page)
  const earlier = button(ctx.page, /Show earlier/)
  for (let i = 0; i < 5 && (await shown(earlier)); i++) await tap(ctx, 'Show earlier', earlier)
  await ctx.page.evaluate(() => window.scrollTo(0, 0))
}
/** A row opens the expense to read. */
async function openExpense(ctx: Ctx, title: string) {
  await openDays(ctx)
  await tap(ctx, `the row "${title}"`, button(ctx.page, new RegExp(title)))
  await sheet(ctx)
}
/** The form: "Edit" on the read view, where there is one (an archived or frozen trip has none, and reads). */
async function editExpense(ctx: Ctx, title: string) {
  await openExpense(ctx, title)
  const edit = button(dialog(ctx.page), 'Edit')
  if (await shown(edit)) {
    await tap(ctx, 'Edit', edit)
    await sheet(ctx)
  }
}
async function addByHand(ctx: Ctx) {
  await tap(ctx, 'Add expense', button(ctx.page, 'Add expense'))
  await expect(ctx.page.getByRole('textbox', { name: 'Amount' })).toBeVisible()
  await idle(ctx.page)
}
async function fillYen(ctx: Ctx) {
  ctx.steps.push('choose JPY, type 18400 and a description')
  const d = dialog(ctx.page)
  await ctx.page.getByRole('button', { name: 'Currency: GBP' }).click()
  await ctx.page.getByRole('button', { name: 'JPY', exact: true }).click()
  await d.getByRole('textbox', { name: 'Amount' }).fill('18400')
  await d.getByRole('textbox', { name: 'What was it for?' }).fill('Dinner for the whole villa')
  await idle(ctx.page)
  await expect(d.getByText(/= ?£|≈ ?£/).first()).toBeVisible()
}
function scanned() {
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
async function settleUp(ctx: Ctx) {
  await tap(ctx, 'Settle up', ctx.page.getByRole('button', { name: 'Settle up', exact: true }))
  await sheet(ctx)
}
/**
 * The organiser's "Ramen crawl booking fee" with a receipt of one kind: a photo, a PDF, or a picture whose link fails. `archived` makes the trip
 * read-only, so the expense opens as its detail and not in the editor.
 */
const RECEIPT_FILES = { photo: 'jpg', pdf: 'pdf', failed: 'gone.jpg' } as const
function receiptRow(nn: number, kind: keyof typeof RECEIPT_FILES, archived: boolean): Screen {
  return {
    nn,
    screen: 'money',
    state: `${archived ? 'expense-read-only' : 'expense-editor'}-receipt-${kind}`,
    viewer: 'organiser',
    url: `${J}/money`,
    before: ({ mock }) => {
      if (archived) mock.db.trips.find((t) => t.id === D.japow)!.archived_at = at(-1)
      mock.db.expenses.find((e) => e.id === D.expPlain)!.receipt_url = `${P.olivia}/ramen.${RECEIPT_FILES[kind]}`
      if (kind === 'failed') mock.override({ match: (t) => t.includes('object/sign') && t.includes('gone'), status: 404, body: { message: 'not found' } })
    },
    act: async (c) => {
      await editExpense(c, 'Ramen crawl booking fee')
      const square = dialog(c.page).locator('[data-receipt-preview]')
      await expect(square).toHaveAttribute('data-receipt-preview', kind === 'photo' ? 'picture' : kind)
      await square.scrollIntoViewIfNeeded()
      await idle(c.page)
    },
  }
}

/** The dinner question, in its own sheet. */
async function dinnerQuestion(ctx: Ctx) {
  await planLens(ctx, 'Questions')
  await tap(ctx, 'the dinner question', button(ctx.page, /^Where should the big Saturday dinner/))
  await sheet(ctx)
}
/** Profile, from the trip menu. */
async function profile(ctx: Ctx) {
  await openMenu(ctx, 'Profile')
  await sheet(ctx)
}
/** Every person on the trip can be paid with a pay app, so Settle up shows its pay buttons. */
function payHandles({ mock }: Ctx) {
  mock.db.payment_handles = mock.db.users.map((u) => ({ user_id: u.id, handles: { monzo: String(u.first_name).toLowerCase().replace(/[^a-z]/g, '') || 'friend', paypal: 'ExampleName' }, added_at: at(-90), changed_at: at(-40) }))
}
/** One invitation of each kind, as the site admin's list reads them. */
function invitationRows() {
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
const answer = (ctx: Ctx, target: string, body: unknown) => ctx.mock.override({ match: (t) => t === target, body })

export const SCREENS: Screen[] = [
  // ----------------------------------------------------------- signed out
  { nn: 1, screen: 'sign-in', state: 'default', viewer: 'anonymous', url: '/login' },
  { nn: 2, screen: 'sign-up', state: 'with-invitation', viewer: 'anonymous', url: '/signup?code=LINKCODE1' },
  { nn: 3, screen: 'join', state: 'invitation', viewer: 'anonymous', url: '/join/LINKCODE1' },
  // ----------------------------------------------------------- dashboard
  { nn: 4, screen: 'dashboard', state: 'many-trips', viewer: 'participant', url: '/', desktop: true },
  {
    nn: 5,
    screen: 'dashboard',
    state: 'past-trips-open',
    viewer: 'participant',
    url: '/',
    desktop: true,
    act: async (c) => {
      c.steps.push('scroll to Past trips (always on the page now)')
      await c.page.getByRole('heading', { name: /^Past trips/ }).evaluate((el) => el.scrollIntoView({ block: 'start' }))
    },
  },
  { nn: 6, screen: 'dashboard', state: 'new-user-empty', viewer: 'emptyuser', url: '/', desktop: true },
  // ----------------------------------------------------------- today
  { nn: 10, screen: 'today', state: 'planning', viewer: 'organiser', url: J, desktop: true },
  { nn: 11, screen: 'today', state: 'planning', viewer: 'participant', url: J, desktop: true },
  { nn: 12, screen: 'today', state: 'not-replied-trip-full', viewer: 'newcomer', url: J },
  { nn: 13, screen: 'today', state: 'are-you-coming-card', viewer: 'newcomer', url: `/${D.annecy}`, before: ({ mock }) => addOpenTrip(mock.db), act: async (c) => expect(c.page.getByTestId('are-you-coming-card')).toBeVisible() },
  { nn: 14, screen: 'today', state: 'finished-trip', viewer: 'participant', url: `/${D.dolomites}`, desktop: true },
  { nn: 15, screen: 'today', state: 'new-trip-empty', viewer: 'organiser', url: `/${D.sail}`, desktop: true },
  { nn: 16, screen: 'today', state: 'old-trip', viewer: 'participant', url: `/${D.lisbon}` },
  { nn: 17, screen: 'today', state: 'are-you-coming-new-trip', viewer: 'participant', url: `/${D.sail}`, act: async (c) => {
      await expect(c.page.getByTestId('are-you-coming-card')).toBeVisible()
      await expect(c.page.getByText('Nothing posted yet').first()).toBeVisible()
    } },
  // ----------------------------------------------------------- on the trip
  ...(['organiser', 'participant'] as const).map(
    (viewer, i): Screen => ({ nn: 18 + i, screen: 'today', state: 'on-the-trip', viewer, url: J, db: 'during', desktop: true, act: async (c) => expect(c.page.getByText(/Day 2 of 8/).first()).toBeVisible() })
  ),
  // ----------------------------------------------------------- plan
  { nn: 20, screen: 'plan', state: 'questions', viewer: 'organiser', url: `${J}/plan`, desktop: true, act: (c) => planLens(c, 'Questions') },
  { nn: 21, screen: 'plan', state: 'questions', viewer: 'participant', url: `${J}/plan`, act: (c) => planLens(c, 'Questions') },
  { nn: 22, screen: 'plan', state: 'days', viewer: 'organiser', url: `${J}/plan`, desktop: true, act: (c) => planLens(c, 'Days') },
  { nn: 23, screen: 'plan', state: 'days', viewer: 'participant', url: `${J}/plan`, act: (c) => planLens(c, 'Days') },
  {
    nn: 24,
    screen: 'plan',
    state: 'map',
    viewer: 'organiser',
    url: `${J}/plan`,
    desktop: true,
    act: async (c) => {
      await planLens(c, 'Map')
      await expect(c.page.locator('.leaflet-container')).toBeVisible()
      await c.page.waitForTimeout(800)
    },
  },
  {
    nn: 25,
    screen: 'plan',
    state: 'question-detail-votes',
    viewer: 'organiser',
    url: `${J}/plan`,
    act: dinnerQuestion,
  },
  {
    nn: 26,
    screen: 'plan',
    state: 'manage-question',
    viewer: 'organiser',
    url: `${J}/plan`,
    act: async (c) => {
      await dinnerQuestion(c)
      await tap(c, 'Manage on the dinner question', button(dialog(c.page), /^Manage/))
      await sheet(c)
    },
  },
  { nn: 27, screen: 'plan', state: 'decide-sheet', viewer: 'organiser', url: `${J}?open=decide:${D.qGuide}`, act: sheet },
  { nn: 28, screen: 'plan', state: 'answer-flow', viewer: 'participant', url: `${J}?open=answer-all`, act: sheet },
  {
    nn: 29,
    screen: 'plan',
    state: 'add-chooser',
    viewer: 'organiser',
    url: `${J}/plan`,
    act: async (c) => {
      await tap(c, 'Add', addSlot(c.page))
      await sheet(c)
    },
  },
  {
    nn: 30,
    screen: 'plan',
    state: 'ask-the-group-form',
    viewer: 'organiser',
    url: `${J}/plan`,
    act: async (c) => {
      await tap(c, 'Add', addSlot(c.page))
      await tap(c, 'the question choice', button(dialog(c.page), /^A question for the group/))
      await sheet(c)
    },
  },
  {
    nn: 31,
    screen: 'plan',
    state: 'add-plan-entry-form',
    viewer: 'organiser',
    url: `${J}/plan`,
    act: async (c) => {
      await tap(c, 'Add', addSlot(c.page))
      await tap(c, 'the plan entry choice', button(dialog(c.page), /^Something that’s happening/))
      await sheet(c)
    },
  },
  {
    nn: 32,
    screen: 'plan',
    state: 'entry-detail',
    viewer: 'organiser',
    url: `${J}/plan`,
    act: async (c) => {
      await planLens(c, 'Days')
      await tap(c, 'the welcome dinner entry', c.page.getByText('Welcome dinner'))
      await sheet(c)
    },
  },
  {
    nn: 33,
    screen: 'plan',
    state: 'ideas',
    viewer: 'participant',
    url: `${J}/plan`,
    act: async (c) => {
      await planLens(c, 'Questions')
      await tap(c, 'Ideas', button(c.page, /^Ideas\b/))
      await c.page.getByText('Snow monkeys at Jigokudani').first().scrollIntoViewIfNeeded()
    },
  },
  { nn: 34, screen: 'plan', state: 'empty', viewer: 'organiser', url: `/${D.sail}/plan` },
  { nn: 35, screen: 'plan', state: 'days-on-the-trip', viewer: 'participant', url: `${J}/plan`, db: 'during', act: (c) => planLens(c, 'Days') },
  {
    nn: 36,
    screen: 'plan',
    state: 'decided-question',
    viewer: 'participant',
    url: `${J}?open=question:${D.qPass}`,
    // New: its sheet. Old: the list, scrolled to the card.
    act: async (c) => expect(c.page.getByText('Which lift pass should we get?').filter({ visible: true }).first()).toBeVisible(),
  },
  { nn: 39, screen: 'people', state: 'full-trip-not-replied', viewer: 'newcomer', url: `${J}/people` },
  // ----------------------------------------------------------- people
  { nn: 40, screen: 'people', state: 'list', viewer: 'organiser', url: `${J}/people`, act: async (c) => expect(button(c.page, /^Replies and places/)).toBeVisible() },
  { nn: 41, screen: 'people', state: 'list', viewer: 'participant', url: `${J}/people` },
  {
    nn: 42,
    screen: 'people',
    state: 'waitlist',
    viewer: 'organiser',
    url: `${J}/people`,
    act: async (c) => {
      c.steps.push('scroll to the Waitlist group')
      await c.page.getByRole('heading', { name: /^Waitlist/ }).first().evaluate((el) => el.scrollIntoView({ block: 'start' }))
    },
  },
  {
    nn: 43,
    screen: 'people',
    state: 'dependencies',
    viewer: 'organiser',
    url: `${J}/people`,
    act: async (c) => {
      await tap(c, 'Replies that depend on others', button(c.page, /depend on others/i))
      await sheet(c)
    },
  },
  {
    nn: 44,
    screen: 'people',
    state: 'invite-sheet-with-link',
    viewer: 'organiser',
    url: `${J}/people`,
    act: async (c) => {
      await tap(c, 'Invite someone', button(c.page, /^Invite someone/))
      await tap(c, 'Make an invite link', button(dialog(c.page), 'Make an invite link'))
      await expect(button(dialog(c.page), 'Copy link')).toBeVisible()
      await idle(c.page)
    },
  },
  {
    nn: 45,
    screen: 'people',
    state: 'manage-person',
    viewer: 'organiser',
    url: `${J}/people`,
    act: async (c) => {
      await tap(c, 'a person’s name', c.page.getByTestId('person-row').filter({ hasText: 'Alexander' }).first())
      await sheet(c)
    },
  },
  { nn: 46, screen: 'people', state: 'reply-chooser', viewer: 'newcomer', url: `/${D.annecy}?open=rsvp`, before: ({ mock }) => addOpenTrip(mock.db), act: sheet },
  {
    nn: 47,
    screen: 'people',
    state: 'reply-tracking-settings',
    viewer: 'organiser',
    url: `${J}/people`,
    act: async (c) => {
      await tap(c, 'the Replies and places row', button(c.page, /^Replies and places/))
      await sheet(c)
    },
  },
  { nn: 48, screen: 'people', state: 'new-trip', viewer: 'organiser', url: `/${D.sail}/people` },
  { nn: 49, screen: 'todos', state: 'held-until-reply', viewer: 'newcomer', url: `${J}?open=todos-all`, act: sheet },
  // ----------------------------------------------------------- money
  { nn: 50, screen: 'money', state: 'list', viewer: 'organiser', url: `${J}/money`, desktop: true },
  { nn: 51, screen: 'money', state: 'list', viewer: 'participant', url: `${J}/money`, desktop: true },
  { nn: 52, screen: 'money', state: 'list-all-days', viewer: 'organiser', url: `${J}/money`, desktop: true, act: openDays },
  {
    nn: 53,
    screen: 'money',
    state: 'position-breakdown',
    viewer: 'participant',
    url: `${J}/money`,
    act: async (c) => {
      await tap(c, 'How this adds up', button(c.page, /How this adds up/))
      await sheet(c)
    },
  },
  { nn: 54, screen: 'money', state: 'expense-detail-plain', viewer: 'organiser', url: `${J}/money`, act: (c) => openExpense(c, 'Goggles bulk order') },
  { nn: 55, screen: 'money', state: 'expense-detail-itemised', viewer: 'organiser', url: `${J}/money?editExpense=${D.expDinnerItem}`, act: sheet },
  {
    nn: 56,
    screen: 'money',
    state: 'add-expense-chooser',
    viewer: 'participant',
    url: `${J}/money`,
    act: async (c) => {
      await tap(c, 'Add', addSlot(c.page))
      await sheet(c)
    },
  },
  { nn: 57, screen: 'money', state: 'add-expense-empty-form', viewer: 'organiser', url: `${J}/money`, act: addByHand },
  {
    nn: 58,
    screen: 'money',
    state: 'add-expense-yen-echo',
    viewer: 'organiser',
    url: `${J}/money`,
    act: async (c) => {
      await addByHand(c)
      await fillYen(c)
    },
  },
  {
    nn: 59,
    screen: 'money',
    state: 'add-expense-custom-split',
    viewer: 'organiser',
    url: `${J}/money`,
    act: async (c) => {
      await addByHand(c)
      await fillYen(c)
      const d = dialog(c.page)
      await tap(c, 'the split line', button(d, /^Split\b/))
      await tap(c, 'Custom', button(dialog(c.page), 'Custom'))
    },
  },
  {
    nn: 60,
    screen: 'money',
    state: 'scan-prefill',
    viewer: 'organiser',
    url: `${J}/money`,
    before: ({ mock }) => mock.override({ match: (t) => t === 'functions/parse-receipt', body: { success: true, data: scanned() } }),
    act: async (c) => {
      await tap(c, 'Add expense', button(c.page, 'Add expense'))
      const chooser = c.page.waitForEvent('filechooser')
      await tap(c, 'Scan or attach a receipt', button(c.page, /Scan or attach a receipt/))
      await tap(c, 'Choose a photo or PDF', button(c.page, 'Choose a photo or PDF'))
      await (await chooser).setFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: RECEIPT_PNG })
      await expect(c.page.getByRole('textbox', { name: 'What was it for?' })).toHaveValue(/Uoharu/, { timeout: 20_000 })
      await idle(c.page)
    },
  },
  { nn: 61, screen: 'money', state: 'claim-my-items', viewer: 'participant', url: `/claim/${CLAIM_CODE_DESIGN}` },
  { nn: 62, screen: 'money', state: 'claim-who-had-what', viewer: 'organiser', url: `/claim/${CLAIM_CODE_DESIGN}?assign=1` },
  { nn: 63, screen: 'money', state: 'settle-up', viewer: 'organiser', url: `${J}/money`, act: settleUp },
  { nn: 64, screen: 'money', state: 'settle-up', viewer: 'participant', url: `${J}/money`, act: settleUp },
  {
    nn: 65,
    screen: 'money',
    state: 'record-a-payment',
    viewer: 'participant',
    url: `${J}/money`,
    act: async (c) => {
      await tap(c, 'Record a payment', button(c.page, /Record a payment/))
      await sheet(c)
    },
  },
  {
    nn: 66,
    screen: 'money',
    state: 'my-statement',
    viewer: 'participant',
    url: `${J}/money`,
    act: async (c) => {
      await settleUp(c)
      await tap(c, 'My statement', button(c.page, 'My statement'))
      await expect(c.page.getByRole('dialog', { name: /Statement for/ })).toBeVisible()
      await idle(c.page)
    },
  },
  { nn: 67, screen: 'money', state: 'frozen-settled', viewer: 'participant', url: `/${D.dolomites}/money`, desktop: true },
  {
    nn: 68,
    screen: 'money',
    state: 'frozen-settled-settle-up',
    viewer: 'organiser',
    url: `/${D.dolomites}/money?tab=settle-up`,
    act: sheet,
  },
  { nn: 69, screen: 'money', state: 'empty', viewer: 'organiser', url: `/${D.sail}/money` },
  // ----------------------------------------------------------- shared sheets
  { nn: 70, screen: 'todos', state: 'sheet', viewer: 'organiser', url: `${J}?open=todos-all`, act: sheet },
  { nn: 71, screen: 'todos', state: 'sheet', viewer: 'participant', url: `${J}?open=todos-all`, act: sheet },
  {
    nn: 72,
    screen: 'todos',
    state: 'add-form',
    viewer: 'organiser',
    url: `${J}?open=todos-all`,
    act: async (c) => {
      await sheet(c)
      await tap(c, 'new to-do', button(dialog(c.page), 'New to-do'))
      await sheet(c)
    },
  },
  { nn: 73, screen: 'travel', state: 'your-travel', viewer: 'organiser', url: `${J}?open=travel-details`, act: sheet },
  { nn: 74, screen: 'travel', state: 'your-travel-empty', viewer: 'participant', url: `${J}?open=travel-details`, act: sheet },
  { nn: 75, screen: 'menu', state: 'trip-menu', viewer: 'organiser', url: J, act: (c) => openMenu(c) },
  { nn: 76, screen: 'menu', state: 'trip-menu', viewer: 'participant', url: J, act: (c) => openMenu(c) },
  {
    nn: 77,
    screen: 'profile',
    state: 'sheet',
    viewer: 'participant',
    url: J,
    act: async (c) => {
      await profile(c)
    },
  },
  {
    nn: 78,
    screen: 'ask',
    state: 'empty-with-chips',
    viewer: 'participant',
    url: J,
    act: async (c) => {
      await tap(c, 'Ask', askButton(c.page))
      await expect(dialog(c.page).locator('textarea')).toBeVisible()
      await expect(dialog(c.page).getByText(/Ask anything about/)).toBeVisible()
    },
  },
  {
    nn: 79,
    screen: 'ask',
    state: 'thread-with-confirm-card',
    viewer: 'organiser',
    url: J,
    before: ({ mock }) => addChatThread(mock.db, P.olivia),
    act: async (c) => {
      await tap(c, 'Ask', askButton(c.page))
      await expect(c.page.getByTestId('action-card')).toBeVisible()
      await idle(c.page)
    },
  },
  {
    nn: 80,
    screen: 'notes',
    state: 'announcements-on-today',
    viewer: 'participant',
    url: J,
    act: async (c) => {
      c.steps.push('scroll to the latest note')
      await c.page.getByRole('heading', { name: /Latest note/ }).first().scrollIntoViewIfNeeded()
      await expect(c.page.getByText(/· Pinned ·/).first()).toBeVisible()
    },
  },
  {
    nn: 81,
    screen: 'notes',
    state: 'composer',
    viewer: 'organiser',
    url: J,
    act: async (c) => {
      await tap(c, 'Add', addSlot(c.page))
      await tap(c, 'Note', button(dialog(c.page), /^Note/))
      await expect(c.page.getByRole('textbox', { name: 'Message' })).toBeVisible()
    },
  },
  // ----------------------------------------------------------- organiser tools
  { nn: 82, screen: 'organise', state: 'waiting-on', viewer: 'organiser', url: `${J}?tab=console`, act: sheet },
  ...(['Bookings', 'Activity', 'Emails'] as const).map(
    (name, i): Screen => ({
      nn: 83 + i,
      screen: 'organise',
      state: name.toLowerCase(),
      viewer: 'organiser',
      url: `${J}?tab=console`,
      act: async (c) => {
        await sheet(c)
        await tap(c, `${name} view`, choice(dialog(c.page), new RegExp(name)))
        await idle(c.page)
        if (name === 'Emails') await expect(dialog(c.page).getByText('Sent', { exact: true }).first()).toBeVisible()
      },
    })
  ),
  {
    nn: 86,
    screen: 'organise',
    state: 'booking-editor',
    viewer: 'organiser',
    url: `${J}?tab=console`,
    act: async (c) => {
      await sheet(c)
      await tap(c, 'Bookings view', choice(dialog(c.page), /Bookings/))
      await tap(c, 'add a booking', button(dialog(c.page), /add a booking/i))
      await sheet(c)
    },
  },
  // ----------------------------------------------------------- admin
  ...([
    ['health', /Health/],
    ['assistant', /Assistant/],
    ['ai-usage', /AI usage/],
    ['users', /Users/],
    ['trips', /Trips/],
  ] as const).map(
    ([state, name], i): Screen => ({
      nn: 87 + i,
      screen: 'admin',
      state,
      viewer: 'organiser',
      url: '/admin',
      desktop: true,
      act: async (c) => {
        await tap(c, `${state} tab`, c.page.getByRole('tab', { name }))
        await idle(c.page)
      },
    })
  ),
  // ----------------------------------------------------------- public pages
  { nn: 92, screen: 'public-receipt', state: 'claim', viewer: 'anonymous', url: '/receipt#t=design-token-receipt' },
  { nn: 93, screen: 'public-confirm-payment', state: 'valid', viewer: 'anonymous', url: '/confirm-payment#t=design-token-payment' },
  { nn: 94, screen: 'public-unsubscribe', state: 'confirm', viewer: 'anonymous', url: '/unsubscribe#t=design-token-unsubscribe' },
  // ----------------------------------------------------------- error, empty, loading
  {
    nn: 95,
    screen: 'state',
    state: 'trip-load-failed',
    viewer: 'participant',
    url: J,
    before: (c) => {
      c.steps.push('the backend answers 500 for the trip')
      c.mock.override({ match: (t) => t === 'rest/trips', status: 500, body: { message: 'fixture failure' } })
    },
    act: async (c) => {
      await expect(button(c.page, /try again|retry/i)).toBeVisible({ timeout: 30_000 })
    },
  },
  {
    nn: 96,
    screen: 'state',
    state: 'offline-banner',
    viewer: 'participant',
    url: J,
    act: async (c) => {
      c.steps.push('go offline after the page has loaded')
      await c.page.context().setOffline(true)
      await expect(c.page.getByText(/no signal/i).first()).toBeVisible()
    },
  },
  { nn: 97, screen: 'state', state: 'loading-trip', viewer: 'participant', url: J, busy: true, before: (c) => hold(c, 'rest/trips'), act: async (c) => c.page.waitForTimeout(1500) },
  { nn: 98, screen: 'state', state: 'loading-money-skeleton', viewer: 'participant', url: `${J}/money`, busy: true, before: (c) => hold(c, 'rest/expenses'), act: async (c) => c.page.waitForTimeout(2000) },
  {
    nn: 99,
    screen: 'state',
    state: 'error-toast-over-form',
    viewer: 'organiser',
    url: `${J}/money`,
    act: async (c) => {
      await addByHand(c)
      c.steps.push('type 12.50 and a description, save while the database refuses it')
      await c.page.getByRole('textbox', { name: 'Amount' }).fill('12.50')
      await c.page.getByRole('textbox', { name: 'What was it for?' }).fill('Lift passes')
      c.mock.override({ match: (t, m) => t === 'rpc/save_expense' && m === 'POST', status: 400, body: { message: 'refused' } })
      await dialog(c.page).locator('button[type="submit"]').click()
      await expect(button(c.page, 'Dismiss notification')).toBeVisible()
    },
  },
  // ----------------------------------------------------------- the trip's life and your account
  { nn: 103, screen: 'lifecycle', state: 'trip-archived', viewer: 'organiser', url: J, before: ({ mock }) => void (mock.db.trips[0].archived_at = at(-1)), act: async (c) => expect(c.page.getByText(/This trip is archived/).first()).toBeVisible() },
  {
    nn: 104,
    screen: 'lifecycle',
    state: 'archive-trip',
    viewer: 'organiser',
    url: J,
    act: async (c) => {
      await openMenu(c, 'Archive trip')
      await sheet(c)
    },
  },
  {
    nn: 105,
    screen: 'lifecycle',
    state: 'leave-blocked',
    viewer: 'participant',
    url: J,
    before: (c) => answer(c, 'rpc/trip_leave_check', { can_leave: false, blockers: [{ code: 'balance', net_minor: -1500, currency: 'GBP' }] }),
    act: async (c) => {
      await openMenu(c, 'Leave trip')
      await expect(dialog(c.page).getByText(/You still owe/).first()).toBeVisible()
    },
  },
  {
    nn: 106,
    screen: 'lifecycle',
    state: 'delete-trip',
    viewer: 'organiser',
    // A trip with no money on it: one with expenses and other people is refused, not deleted (the database's rule, which the mock follows).
    url: `/${D.sail}`,
    act: async (c) => {
      await openMenu(c, 'Delete trip')
      await expect(dialog(c.page).getByText('On it now: 2 people, 0 expenses, 0 payments.')).toBeVisible()
      await expect(dialog(c.page).getByRole('textbox')).toBeVisible()
      await idle(c.page)
    },
  },
  {
    nn: 107,
    screen: 'lifecycle',
    state: 'calendar-link',
    viewer: 'participant',
    url: J,
    before: (c) => answer(c, 'rpc/calendar_links_list', [{ id: 'link-1', trip_id: D.japow, created_at: at(-3), last_fetched_at: at(-0.1) }]),
    act: async (c) => {
      await openMenu(c, /Add to your calendar/)
      await sheet(c)
      await expect(dialog(c.page).getByText(/A link is on/)).toBeVisible()
    },
  },
  {
    nn: 108,
    screen: 'account',
    state: 'payment-details',
    viewer: 'organiser',
    url: J,
    before: payHandles,
    act: async (c) => {
      await profile(c)
      await tap(c, 'payment details', button(c.page, /Edit payment details|How you.d like to be paid/))
      const details = c.page.getByRole('dialog', { name: /How you.d like to be paid/ })
      await expect(details).toBeVisible()
      // The fields come once the details have loaded.
      await expect(details.locator('input').first()).toBeVisible()
      await idle(c.page)
    },
  },
  {
    nn: 109,
    screen: 'account',
    state: 'delete-account',
    viewer: 'participant',
    url: J,
    before: (c) => answer(c, 'rpc/account_deletion_check', { deleted: false, blockers: [] }),
    act: async (c) => {
      await profile(c)
      await tap(c, 'Delete my account', button(c.page, /^Delete my account/))
      await expect(dialog(c.page).getByRole('textbox')).toBeVisible()
      await idle(c.page)
    },
  },
  {
    nn: 110,
    screen: 'money',
    state: 'settle-up-pay-buttons',
    viewer: 'participant',
    url: `${J}/money`,
    before: payHandles,
    act: async (c) => {
      await settleUp(c)
      // The buttons come once the payees have loaded.
      await expect(dialog(c.page).getByRole('link', { name: /with PayPal/ }).first()).toBeVisible()
      await idle(c.page)
    },
  },
  // ----------------------------------------------------------- states the builders had not measured
  {
    nn: 111,
    screen: 'recap',
    state: 'finished-trip',
    viewer: 'organiser',
    url: `/${D.dolomites}`,
    act: async (c) => {
      await openMenu(c, 'Recap')
      await sheet(c)
    },
  },
  {
    nn: 112,
    screen: 'ask',
    state: 'trip-settings',
    viewer: 'organiser',
    url: J,
    act: async (c) => {
      await openMenu(c, 'Assistant settings')
      await sheet(c)
    },
  },
  {
    nn: 113,
    screen: 'lifecycle',
    state: 'edit-trip',
    viewer: 'organiser',
    url: J,
    act: async (c) => {
      await openMenu(c, 'Edit trip')
      await sheet(c)
    },
  },
  {
    nn: 114,
    screen: 'dashboard',
    state: 'new-trip',
    viewer: 'participant',
    url: '/',
    act: async (c) => {
      await tap(c, 'New trip', button(c.page, 'New trip'))
      await sheet(c)
    },
  },
  { nn: 115, screen: 'forgot-password', state: 'default', viewer: 'anonymous', url: '/forgot-password' },
  {
    nn: 116,
    screen: 'people',
    state: 'reset-replies',
    viewer: 'organiser',
    url: `${J}/people`,
    act: async (c) => {
      await openMenu(c, /Replies and places/)
      await tap(c, 'More', button(dialog(c.page), 'More'))
      await tap(c, 'Reset replies', button(c.page, 'Reset replies'))
      await sheet(c)
    },
  },
  {
    nn: 117,
    screen: 'account',
    state: 'emails-and-reminders',
    viewer: 'participant',
    url: J,
    act: async (c) => {
      await profile(c)
      await tap(c, 'Emails and reminders', button(c.page, /^Emails and reminders/))
      await idle(c.page)
    },
  },
  ...(['done', 'failed', 'dismissed'] as const).map(
    (status, i): Screen => ({
      nn: 118 + i,
      screen: 'ask',
      state: `card-${status}`,
      viewer: 'organiser',
      url: J,
      before: ({ mock }) => {
        addChatThread(mock.db, P.olivia)
        Object.assign(mock.db.chat_actions[mock.db.chat_actions.length - 1], { status, finished_at: at(-0.001), error: status === 'failed' ? 'It couldn’t be added. Try again.' : null })
      },
      act: async (c) => {
        await tap(c, 'Ask', askButton(c.page))
        await expect(c.page.getByTestId('action-card')).toBeVisible()
        await idle(c.page)
      },
    })
  ),
  {
    nn: 121,
    screen: 'announcement',
    state: 'popup',
    viewer: 'participant',
    url: '/',
    before: ({ mock }) => {
      mock.db.site_announcements = [{ id: 'announcement-1', title: 'New look', body_md: 'Trips has a **new design**. There is now one Add button in the bottom bar, and Sign out has moved to Profile.', created_by: P.olivia, created_at: at(-1), starts_at: at(-1), ends_at: at(7) }]
      mock.db.announcement_dismissals = []
    },
    act: sheet,
  },
  { nn: 122, screen: 'money', state: 'frozen-expense-detail', viewer: 'participant', url: `/${D.dolomites}/money`, act: async (c) => {
      await c.page.getByRole('heading', { level: 3 }).first().waitFor()
      await tap(c, 'the first expense', c.page.getByRole('heading', { level: 3 }).first().locator('xpath=ancestor::*[.//button][1]').getByRole('button').first())
      await sheet(c)
    } },
  {
    nn: 123,
    screen: 'money',
    state: 'many-expenses-long-names',
    viewer: 'participant',
    url: `${J}/money`,
    before: ({ mock }) => {
      const base = mock.db.expenses.find((e) => e.trip_id === D.japow)!
      for (let i = 0; i < 200; i++)
        mock.db.expenses.push({ ...base, id: `00000000-0000-4000-8000-0000000d${String(i).padStart(4, '0')}`, description: i % 7 ? `Coffee ${i}` : `Shared minibus from the airport to the villa and back again, with the skis ${i}`, client_id: null, receipt_url: null })
    },
  },
  {
    nn: 124,
    reachable: [/^It’s the same one$/, /^Record anyway$/],
    screen: 'money',
    state: 'payment-already-recorded',
    viewer: 'participant',
    url: `${J}/money`,
    before: ({ mock }) =>
      mock.override({
        match: (t) => t === 'rpc/record_payment',
        status: 400,
        body: { code: 'P0001', hint: 'possible_duplicate', message: 'This payment is already recorded', details: JSON.stringify({ id: 'payment-1', status: 'marked_paid', recorded_by: P.olivia, recorded_by_name: 'Olivia Harrington', recorded_at: at(-0.01) }) },
      }),
    act: async (c) => {
      await tap(c, 'Record a payment', button(c.page, /Record a payment/))
      const d = dialog(c.page)
      await d.getByRole('combobox', { name: 'Who did you pay?' }).selectOption(P.olivia)
      await d.getByLabel(/^Amount/).fill('5')
      await d.locator('button[type="submit"]').click()
      await expect(d.getByRole('group', { name: 'Already recorded' })).toBeVisible()
    },
  },
  {
    nn: 125,
    screen: 'state',
    state: 'offline-money',
    viewer: 'participant',
    url: `${J}/money`,
    act: async (c) => {
      c.steps.push('go offline after the page has loaded')
      await c.page.context().setOffline(true)
      await expect(c.page.getByText(/no signal/i).first()).toBeVisible()
    },
  },
  // ----------------------------------------------------------- the screens the first pictures missed
  {
    nn: 126,
    reachable: [/^Lunch at the summit hut$/, /^Team dinner at Kappa-tei$/],
    screen: 'money',
    state: 'what-you-paid-and-owe',
    viewer: 'participant',
    url: `${J}/money?tab=my-spending`,
    act: async (c) => {
      await sheet(c)
      await expect(c.page.getByRole('dialog', { name: 'What you paid and owe' })).toBeVisible()
    },
  },
  {
    nn: 127,
    screen: 'account',
    state: 'download-my-data',
    viewer: 'participant',
    url: J,
    act: async (c) => {
      await profile(c)
      await tap(c, 'Download my data', button(c.page, /^Download my data/))
      await expect(c.page.getByRole('dialog', { name: 'Download my data' })).toBeVisible()
    },
  },
  { nn: 128, screen: 'todos', state: 'nothing-yet', viewer: 'organiser', url: `/${D.sail}?open=todos-all`, act: sheet },
  {
    nn: 129,
    screen: 'money',
    state: 'finished-square-not-frozen',
    viewer: 'participant',
    url: `/${D.dolomites}/money`,
    before: ({ mock, steps }) => {
      steps.push('unfreeze the finished trip and pay everybody off')
      Object.assign(mock.db.trips.find((t) => t.id === D.dolomites)!, { settlement_snapshot: null, settlement_snapshot_at: null, settlement_snapshot_by: null })
      // What each owes after splitting the three expenses four ways, to the penny.
      const base = mock.db.settlements.find((x) => x.trip_id === D.dolomites)!
      const paid = (n: number, from_user_id: string, to_user_id: string, amount: number) => ({ ...base, id: `00000000-0000-4000-8000-00000000053${n}`, from_user_id, to_user_id, amount, created_by: from_user_id })
      mock.db.settlements = [...mock.db.settlements.filter((x) => x.trip_id !== D.dolomites), paid(0, P.priya, P.olivia, 695.7), paid(1, P.alex, P.olivia, 636.2), paid(2, P.alex, P.marcus, 271.9)]
    },
    act: async (c) => {
      await expect(c.page.getByRole('heading', { level: 3 }).first()).toBeVisible()
      await expect(c.page.getByText('All square').first()).toBeVisible()
    },
  },
  {
    nn: 130,
    screen: 'money',
    state: 'scan-after-choosing-payer-and-split',
    viewer: 'organiser',
    url: `${J}/money`,
    before: ({ mock }) => mock.override({ match: (t) => t === 'functions/parse-receipt', body: { success: true, data: scanned() } }),
    act: async (c) => {
      await addByHand(c)
      const d = dialog(c.page)
      await tap(c, 'the payer line', button(d, /^Paid by/))
      await tap(c, 'Marcus as payer', d.getByRole('radio', { name: /Marcus/ }))
      await tap(c, 'the split line', button(d, /^Split\b/))
      await tap(c, 'leave Jun out', button(d, /Jun/))
      const chooser = c.page.waitForEvent('filechooser')
      await tap(c, 'Scan or attach a receipt', button(c.page, /Scan or attach a receipt/))
      await tap(c, 'Choose a photo or PDF', button(c.page, 'Choose a photo or PDF'))
      await (await chooser).setFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: RECEIPT_PNG })
      await expect(c.page.getByRole('textbox', { name: 'What was it for?' })).toHaveValue(/Uoharu/, { timeout: 20_000 })
      await idle(c.page)
    },
  },
  {
    nn: 131,
    screen: 'dashboard',
    state: 'six-trips',
    viewer: 'participant',
    url: '/',
    desktop: true,
    act: async (c) => {
      const tiles = c.page.locator('[data-trip-hue]')
      await expect(tiles).toHaveCount(6)
      const colours = await tiles.evaluateAll((all) => all.map((t) => getComputedStyle(t).backgroundColor))
      expect(new Set(colours).size, `six different tiles: ${colours.join(' ')}`).toBe(6)
    },
  },
  {
    nn: 132,
    screen: 'lifecycle',
    state: 'leave-blocked-only-organiser',
    viewer: 'organiser',
    url: J,
    before: (c) => answer(c, 'rpc/trip_leave_check', { can_leave: false, blockers: [{ code: 'last_organiser' }] }),
    act: async (c) => {
      await openMenu(c, 'Leave trip')
      await expect(dialog(c.page).getByText(/only organiser/).first()).toBeVisible()
    },
  },
  {
    nn: 134,
    screen: 'money',
    state: 'scan-currency-question',
    viewer: 'organiser',
    url: `${J}/money`,
    before: ({ mock }) => mock.override({ match: (t) => t === 'functions/parse-receipt', body: { success: true, data: scanned() } }),
    act: async (c) => {
      await tap(c, 'Add expense', button(c.page, 'Add expense'))
      const chooser = c.page.waitForEvent('filechooser')
      await tap(c, 'Scan or attach a receipt', button(c.page, /Scan or attach a receipt/))
      await tap(c, 'Choose a photo or PDF', button(c.page, 'Choose a photo or PDF'))
      await (await chooser).setFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: RECEIPT_PNG })
      await expect(c.page.getByRole('textbox', { name: 'What was it for?' })).toHaveValue(/Uoharu/, { timeout: 20_000 })
      await idle(c.page)
      const d = dialog(c.page)
      await tap(c, 'the currency', button(d, /^Currency: JPY/))
      await dialog(c.page).getByRole('textbox', { name: 'Search currency' }).fill('GBP')
      await tap(c, 'pounds', button(dialog(c.page), /^GBP/).last())
      await expect(c.page.getByText(/The receipt was read as/)).toBeVisible()
      await dialog(c.page).getByRole('button', { name: /currency changes back/ }).scrollIntoViewIfNeeded()
    },
  },
  {
    nn: 135,
    screen: 'money',
    state: 'which-amount-question',
    viewer: 'organiser',
    url: `${J}/money`,
    act: async (c) => {
      await addByHand(c)
      const d = dialog(c.page)
      c.steps.push('type 12.505 in pounds and a description, then change to JPY')
      await d.getByRole('textbox', { name: 'Amount' }).fill('12.505')
      await d.getByRole('textbox', { name: 'What was it for?' }).fill('Dinner for the whole villa')
      await c.page.getByRole('button', { name: 'Currency: GBP' }).click()
      await c.page.getByRole('button', { name: 'JPY', exact: true }).click()
      await idle(c.page)
      const question = c.page.getByRole('group', { name: 'Which amount did you mean?' })
      await expect(question).toBeVisible()
      // Both choices and, above them, the box they are about.
      await question.getByRole('button').last().scrollIntoViewIfNeeded()
    },
  },
  {
    nn: 133,
    screen: 'admin',
    state: 'invitations',
    viewer: 'organiser',
    url: '/admin',
    desktop: true,
    before: (c) => answer(c, 'rpc/get_invitation_admin_details', invitationRows()),
    act: async (c) => {
      await tap(c, 'invitations tab', c.page.getByRole('tab', { name: /^Invit/ }))
      await expect(c.page.getByText('JAPOW-NEW-1').filter({ visible: true }).first()).toBeVisible()
    },
  },
  {
    nn: 136,
    screen: 'money',
    state: 'items-someone-left',
    viewer: 'organiser',
    url: `${J}/money?editExpense=${D.expDinnerItem}`,
    before: ({ mock }) => {
      mock.db.trip_participants.find((p) => p.trip_id === D.japow && p.user_id === P.jun)!.active = false
    },
    act: async (c) => {
      await sheet(c)
      const left = button(dialog(c.page), /\(left the trip\)/)
      await expect(left).toHaveAttribute('aria-pressed', 'true')
      await left.scrollIntoViewIfNeeded()
    },
  },
  {
    nn: 137,
    screen: 'money',
    state: 'confirm-what-changes',
    viewer: 'organiser',
    url: `${J}/money`,
    act: async (c) => {
      await editExpense(c, 'Goggles bulk order')
      c.steps.push('change the amount to 240 and save')
      await dialog(c.page).getByRole('textbox', { name: 'Amount' }).fill('240')
      await tap(c, 'save', dialog(c.page).locator('button[type="submit"]'))
      await expect(button(c.page, 'Save anyway')).toBeVisible()
      await idle(c.page)
    },
  },
  {
    nn: 138,
    screen: 'money',
    state: 'someone-else-changed-it',
    viewer: 'organiser',
    url: `${J}/money`,
    act: async (c) => {
      await editExpense(c, 'Goggles bulk order')
      c.steps.push('type 240 while somebody else makes it 210, then save')
      await dialog(c.page).getByRole('textbox', { name: 'Amount' }).fill('240')
      const stored = c.mock.db.expenses.find((e) => e.description === 'Goggles bulk order')!
      Object.assign(stored, { amount: 210, updated_at: new Date().toISOString() })
      await tap(c, 'save', dialog(c.page).locator('button[type="submit"]'))
      await expect(c.page.getByText(/Someone else changed this expense/).first()).toBeVisible()
      await idle(c.page)
      // The two choices, whole, with the buttons under them.
    },
  },
  {
    nn: 139,
    screen: 'money',
    state: 'which-amount-same-currency',
    viewer: 'organiser',
    url: `${J}/money`,
    act: async (c) => {
      await addByHand(c)
      const d = dialog(c.page)
      c.steps.push('type 12.505 and a description')
      await d.getByRole('textbox', { name: 'What was it for?' }).fill('Dinner for the whole villa')
      await d.getByRole('textbox', { name: 'Amount' }).fill('12.505')
      await expect(d.getByRole('group', { name: 'Which amount did you mean?' })).toBeVisible()
      await idle(c.page)
    },
  },
  {
    nn: 140,
    screen: 'money',
    state: 'currency-question-rounding',
    viewer: 'organiser',
    url: `${J}/money`,
    act: async (c) => {
      await addByHand(c)
      const d = dialog(c.page)
      c.steps.push('type 12.50 in pounds and a description, then change to JPY')
      await d.getByRole('textbox', { name: 'Amount' }).fill('12.50')
      await d.getByRole('textbox', { name: 'What was it for?' }).fill('Dinner for the whole villa')
      await c.page.getByRole('button', { name: 'Currency: GBP' }).click()
      await c.page.getByRole('button', { name: 'JPY', exact: true }).click()
      await idle(c.page)
      const back = d.getByRole('button', { name: /currency changes back/ })
      await expect(back).toBeVisible()
      await back.scrollIntoViewIfNeeded()
    },
  },
  {
    nn: 141,
    screen: 'money',
    state: 'someone-else-changed-amount-and-date',
    viewer: 'organiser',
    url: `${J}/money`,
    act: async (c) => {
      await editExpense(c, 'Goggles bulk order')
      c.steps.push('type 240 while somebody else makes it 210 and moves the date, then save')
      await dialog(c.page).getByRole('textbox', { name: 'Amount' }).fill('240')
      const stored = c.mock.db.expenses.find((e) => e.description === 'Goggles bulk order')!
      Object.assign(stored, { amount: 210, payment_date: '2026-12-03', updated_at: new Date().toISOString() })
      await tap(c, 'save', dialog(c.page).locator('button[type="submit"]'))
      await expect(c.page.getByText(/Someone else changed this expense/).first()).toBeVisible()
      await idle(c.page)
      // Down to the row nobody has to choose about.
      await dialog(c.page).getByRole('listitem').last().scrollIntoViewIfNeeded()
    },
  },
  receiptRow(142, 'photo', true),
  receiptRow(143, 'pdf', true),
  receiptRow(144, 'failed', true),
  receiptRow(145, 'photo', false),
  receiptRow(146, 'pdf', false),
  receiptRow(147, 'failed', false),
]
