/** Every screen and state the design capture visits, and how to get there. */
import type { Locator, Page } from '@playwright/test'
import { expect } from '../support/test'
import { PNG_1PX, type MockBackend } from '../support/mock'
import { CLAIM_CODE_DESIGN, D, P, addChatThread, at } from '../support/fixtures/design/db'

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
  /** Do not wait for the network to settle (a request is being held). */
  busy?: boolean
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
async function sheet(ctx: Ctx) {
  await expect(dialog(ctx.page)).toBeVisible()
  await idle(ctx.page)
}
async function hold(ctx: Ctx, target: string) {
  ctx.steps.push(`the backend holds ${target}`)
  ctx.mock.override({ match: (t) => t === target, delay: 45_000 })
}
async function planLens(ctx: Ctx, name: string) {
  await tap(ctx, `${name} view`, ctx.page.getByRole('radio', { name: new RegExp(`^${name}`) }).or(ctx.page.getByRole('tab', { name: new RegExp(`^${name}`) })).or(button(ctx.page, new RegExp(`^${name}( \\d+)?$`))))
  await idle(ctx.page)
}
async function openMenu(ctx: Ctx, item?: string) {
  await tap(ctx, 'the ••• trip menu', button(ctx.page, 'Trip menu'))
  if (item) await tap(ctx, item, ctx.page.getByRole('menuitem', { name: item }))
}
async function openDays(ctx: Ctx) {
  const headers = ctx.page.getByRole('button', { name: /(expense|payment)s?( ·|$)/ })
  await expect(headers.first()).toBeVisible()
  await idle(ctx.page)
  await expect(async () => {
    for (const h of await headers.all()) if ((await h.getAttribute('aria-expanded')) === 'false') await h.click()
    await expect(ctx.page.getByRole('button', { name: /(expense|payment)s?( ·|$)/, expanded: false })).toHaveCount(0, { timeout: 500 })
  }).toPass()
  ctx.steps.push('open every day group')
  await ctx.page.evaluate(() => window.scrollTo(0, 0))
}
async function editExpense(ctx: Ctx, title: string) {
  await openDays(ctx)
  const card = ctx.page.locator('div').filter({ hasText: title }).filter({ has: ctx.page.getByRole('button', { name: 'Edit' }) }).last()
  await tap(ctx, `Edit on "${title}"`, button(card, 'Edit'))
  await sheet(ctx)
}
async function addByHand(ctx: Ctx) {
  await tap(ctx, 'Add expense', button(ctx.page, 'Add expense'))
  await tap(ctx, 'Enter it yourself', button(ctx.page, /Enter it yourself/))
  await expect(ctx.page.getByRole('textbox', { name: 'Amount' })).toBeVisible()
}
async function fillYen(ctx: Ctx) {
  ctx.steps.push('choose JPY, type 18400 and a description')
  const d = dialog(ctx.page)
  await ctx.page.getByText('GBP ▾').click()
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
      await tap(c, 'the past trips toggle', button(c.page, /past|finished/i))
    },
  },
  { nn: 6, screen: 'dashboard', state: 'new-user-empty', viewer: 'emptyuser', url: '/', desktop: true },
  // ----------------------------------------------------------- today
  { nn: 10, screen: 'today', state: 'planning', viewer: 'organiser', url: J, desktop: true },
  { nn: 11, screen: 'today', state: 'planning', viewer: 'participant', url: J, desktop: true },
  { nn: 12, screen: 'today', state: 'not-replied-trip-full', viewer: 'newcomer', url: J },
  { nn: 13, screen: 'today', state: 'are-you-coming-card', viewer: 'newcomer', url: J, before: ({ mock }) => void (mock.db.trips[0].capacity_limit = 12), act: async (c) => expect(c.page.getByTestId('are-you-coming-card')).toBeVisible() },
  { nn: 14, screen: 'today', state: 'finished-trip', viewer: 'participant', url: `/${D.dolomites}`, desktop: true },
  { nn: 15, screen: 'today', state: 'new-trip-empty', viewer: 'organiser', url: `/${D.sail}`, desktop: true },
  { nn: 16, screen: 'today', state: 'old-trip', viewer: 'participant', url: `/${D.lisbon}` },
  { nn: 17, screen: 'today', state: 'are-you-coming-new-trip', viewer: 'participant', url: `/${D.sail}`, act: async (c) => expect(c.page.getByTestId('are-you-coming-card')).toBeVisible() },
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
    act: async (c) => {
      await planLens(c, 'Questions')
      const card = c.page.getByRole('article', { name: /big Saturday dinner/ })
      await tap(c, 'who chose what on the dinner question', card.getByRole('button', { name: 'View all selections' }))
      await c.page.waitForTimeout(300)
    },
  },
  {
    nn: 26,
    screen: 'plan',
    state: 'manage-question',
    viewer: 'organiser',
    url: `${J}/plan`,
    act: async (c) => {
      await planLens(c, 'Questions')
      await tap(c, 'Manage on the dinner question', button(c.page, /^Manage question: Where should the big Saturday/))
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
      await tap(c, 'Add', c.page.getByRole('button', { name: 'Add', exact: true }))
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
      await tap(c, 'Add', c.page.getByRole('button', { name: 'Add', exact: true }))
      await tap(c, 'the question choice', button(dialog(c.page), /question|vote|ask the group/i))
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
      await tap(c, 'Add', c.page.getByRole('button', { name: 'Add', exact: true }))
      await tap(c, 'the plan entry choice', button(dialog(c.page), /happening|on the plan|something/i))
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
      c.steps.push('scroll to the Ideas question')
      await c.page.getByText('Snow monkeys at Jigokudani').first().scrollIntoViewIfNeeded()
    },
  },
  { nn: 34, screen: 'plan', state: 'empty', viewer: 'organiser', url: `/${D.sail}/plan` },
  // ----------------------------------------------------------- people
  { nn: 40, screen: 'people', state: 'list', viewer: 'organiser', url: `${J}/people` },
  { nn: 41, screen: 'people', state: 'list', viewer: 'participant', url: `${J}/people` },
  { nn: 42, screen: 'people', state: 'waitlist', viewer: 'organiser', url: `${J}/people`, act: async (c) => tap(c, 'Waitlist tab', c.page.getByRole('tab', { name: /Waitlist/ })) },
  { nn: 43, screen: 'people', state: 'dependencies', viewer: 'organiser', url: `${J}/people`, act: async (c) => tap(c, 'Dependencies tab', c.page.getByRole('tab', { name: /Dependencies/ })) },
  {
    nn: 44,
    screen: 'people',
    state: 'invite-sheet-with-link',
    viewer: 'organiser',
    url: `${J}/people`,
    act: async (c) => {
      await tap(c, 'Invite', button(c.page, 'Invite'))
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
      await tap(c, 'Manage a person', button(c.page, /^Manage Alexander/))
      await sheet(c)
    },
  },
  { nn: 46, screen: 'people', state: 'reply-chooser', viewer: 'newcomer', url: `${J}?open=rsvp`, before: ({ mock }) => void (mock.db.trips[0].capacity_limit = 12), act: sheet },
  {
    nn: 47,
    screen: 'people',
    state: 'reply-tracking-settings',
    viewer: 'organiser',
    url: `${J}/people`,
    act: async (c) => {
      await tap(c, 'reply tracking settings', button(c.page, /settings|reply tracking|RSVP/i))
      await sheet(c)
    },
  },
  { nn: 48, screen: 'people', state: 'new-trip', viewer: 'organiser', url: `/${D.sail}/people` },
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
      await tap(c, 'See my breakdown', button(c.page, /See my breakdown/))
      await sheet(c)
    },
  },
  { nn: 54, screen: 'money', state: 'expense-detail-plain', viewer: 'organiser', url: `${J}/money`, act: (c) => editExpense(c, 'Goggles bulk order') },
  { nn: 55, screen: 'money', state: 'expense-detail-itemised', viewer: 'organiser', url: `${J}/money?editExpense=${D.expDinnerItem}`, act: sheet },
  {
    nn: 56,
    screen: 'money',
    state: 'add-expense-chooser',
    viewer: 'organiser',
    url: `${J}/money`,
    act: async (c) => {
      await tap(c, 'Add expense', button(c.page, 'Add expense'))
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
      await tap(c, 'the split line', button(d, /^Split equally/))
      await tap(c, 'Custom', dialog(c.page).getByRole('radio', { name: 'Custom' }).or(dialog(c.page).getByRole('tab', { name: 'Custom' })).or(button(dialog(c.page), 'Custom')))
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
      await tap(c, 'Scan a receipt', button(c.page, /Scan a receipt/))
      const chooser = c.page.waitForEvent('filechooser')
      await tap(c, 'Choose a photo or PDF', button(c.page, 'Choose a photo or PDF'))
      await (await chooser).setFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: PNG_1PX })
      await expect(c.page.getByText(/Uoharu|Sashimi/).or(c.page.locator('input[value*="Uoharu"]')).first()).toBeVisible({ timeout: 20_000 })
      await idle(c.page)
    },
  },
  { nn: 61, screen: 'money', state: 'claim-my-items', viewer: 'participant', url: `/claim/${CLAIM_CODE_DESIGN}` },
  { nn: 62, screen: 'money', state: 'claim-who-had-what', viewer: 'organiser', url: `/claim/${CLAIM_CODE_DESIGN}?assign=1` },
  {
    nn: 63,
    screen: 'money',
    state: 'settle-up',
    viewer: 'organiser',
    url: `${J}/money`,
    act: async (c) => {
      await tap(c, 'Settle', c.page.getByRole('button', { name: 'Settle', exact: true }))
      await sheet(c)
    },
  },
  {
    nn: 64,
    screen: 'money',
    state: 'settle-up',
    viewer: 'participant',
    url: `${J}/money`,
    act: async (c) => {
      await tap(c, 'Settle', c.page.getByRole('button', { name: 'Settle', exact: true }))
      await sheet(c)
    },
  },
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
      await tap(c, 'Settle', c.page.getByRole('button', { name: 'Settle', exact: true }))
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
      await tap(c, 'new to-do', button(dialog(c.page), /new to-do|add to-do|add a to-do|^\+/i))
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
      await openMenu(c, 'Profile')
      await sheet(c)
    },
  },
  {
    nn: 78,
    screen: 'ask',
    state: 'empty-with-chips',
    viewer: 'participant',
    url: J,
    act: async (c) => {
      await tap(c, 'Ask', button(c.page, 'Ask the assistant'))
      await expect(dialog(c.page).locator('textarea')).toBeVisible()
      await idle(c.page)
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
      await tap(c, 'Ask', button(c.page, 'Ask the assistant'))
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
      c.steps.push('scroll to Announcements')
      await c.page.getByRole('region', { name: 'Announcements' }).scrollIntoViewIfNeeded()
    },
  },
  {
    nn: 81,
    screen: 'notes',
    state: 'composer',
    viewer: 'organiser',
    url: J,
    act: async (c) => {
      const region = c.page.getByRole('region', { name: 'Announcements' })
      await tap(c, 'post an update', region.getByRole('button', { name: /post|new|add|share|write|\+/i }))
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
        await tap(c, `${name} view`, dialog(c.page).getByRole('tab', { name: new RegExp(name) }).or(dialog(c.page).getByRole('radio', { name: new RegExp(name) })))
        await idle(c.page)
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
      await tap(c, 'Bookings view', dialog(c.page).getByRole('tab', { name: /Bookings/ }).or(dialog(c.page).getByRole('radio', { name: /Bookings/ })))
      await tap(c, 'track a booking', button(dialog(c.page), /track/i))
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
      url: '/',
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
      await expect(c.page.getByText(/offline/i).first()).toBeVisible()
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
      c.steps.push('type 12.50 and a description, save while the connection drops')
      await c.page.getByRole('textbox', { name: 'Amount' }).fill('12.50')
      await c.page.getByRole('textbox', { name: 'What was it for?' }).fill('Lift passes')
      c.mock.override({ match: (t, m) => t === 'rpc/save_expense' && m === 'POST', abort: true })
      await dialog(c.page).locator('button[type="submit"]').click()
      await expect(button(c.page, 'Dismiss notification')).toBeVisible()
    },
  },
]
