/**
 * The jobs of the plan (section 5.3 of the round's plan), each done in two builds, "before" and "now", counting taps, screens and typed fields.
 *
 * Run with its own config, which serves the two builds:
 *   JOURNEYS_BEFORE_DIST=<dist of 494579a6> JOURNEYS_NOW_DIST=<dist of this tree> npx playwright test -c playwright.journeys.config.ts journeys
 *
 * A control that is not there fails the script. Where a job could not be done at all, the "before" side says so and asserts what is missing.
 * The table goes to JOURNEYS_OUT/journeys.md (e2e/support/journeysTable.ts, after the run).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, devices, type Browser, type Page } from '@playwright/test'
import { test, expect } from '../support/test'
import { MockBackend } from '../support/mock'
import { Walker, answerCreateTrip, answerJoin, start, quiet, type Counts, type Start } from '../support/journeys'
import { BUILDS, OUT, type Build, type Row, type Side } from '../support/journeysTable'
import { D, P, addOpenTrip, at } from '../support/fixtures/design/db'

// The browser suite's config also matches this folder; it has one build only.
test.skip(!process.env.JOURNEYS, 'needs playwright.journeys.config.ts, which serves the two builds')

const J = `/${D.japow}`

interface Job {
  nn: number
  id: string
  job: string
  target: string
  /** Taps "now" may cost over "before". */
  extra?: number
  start: Start & { url: string }
  /** Returns nothing when the job was done; otherwise why it cannot be done in this build (asserted by the script). */
  run: (w: Walker, build: Build) => Promise<{ impossible?: string; note?: string } | void>
}

const button = (scope: Page | ReturnType<Page['getByRole']>, name: string | RegExp) => scope.getByRole('button', { name })
const dialog = (page: Page) => page.getByRole('dialog').last()
const field = (scope: Page | ReturnType<Page['getByRole']>, name: string | RegExp) => scope.getByRole('textbox', { name })

async function newTripBasics(w: Walker) {
  const { page } = w
  await w.tap('New trip', button(page, 'New trip'))
  await w.type('the name', field(dialog(page), 'Trip name'), 'Alps')
  await w.type('the place', field(dialog(page), 'Location'), 'Annecy')
  await w.tap('Next', button(dialog(page), 'Next'))
  await w.type('the first day', dialog(page).getByLabel('Start date'), '2027-06-01')
  await w.type('the last day', dialog(page).getByLabel('End date'), '2027-06-05')
  await w.tap('Next', button(dialog(page), 'Next'))
}
const createdTrip = (mock: MockBackend) => mock.db.trips.find((t) => t.name === 'Alps')!

const JOBS: Job[] = [
  {
    nn: 1,
    id: 'copy-address',
    job: 'Copy the address of the stay, on the trip',
    target: '1',
    start: { who: 'priya', during: true, url: J },
    async run(w, build) {
      const { page } = w
      if (build === 'now') {
        await w.read('the address', page.getByText('Echoland, Hakuba, Nagano'))
        await w.tap('Copy address', button(page, 'Copy address'))
        return
      }
      await w.tap('Plan', page.getByRole('navigation').getByRole('button', { name: 'Plan', exact: true }))
      await w.tap('Past days', button(page, /Past days|Earlier/))
      await w.tap('the check-in', page.getByText('Check in at Villa Shirakaba'))
      await expect(button(dialog(page), /copy address/i)).toHaveCount(0)
      await expect(dialog(page)).not.toContainText('Echoland, Hakuba, Nagano')
      return { impossible: 'no Copy, and the address is not printed' }
    },
  },
  {
    nn: 2,
    id: 'yen-for-four',
    job: '¥4,800 for four people',
    target: '7',
    start: { who: 'priya', during: true, url: J },
    async run(w) {
      const { page, mock } = w
      await w.tap('Add expense', button(page, 'Add expense'))
      await expect(field(dialog(page), 'Amount')).toBeVisible()
      const currency = dialog(page).getByRole('button', { name: /^Currency: / })
      const already = (await currency.getAttribute('aria-label'))?.endsWith('JPY') || (await currency.innerText()).includes('JPY')
      if (!already) {
        await w.tap('Currency', currency)
        await w.tap('JPY', page.getByRole('button', { name: 'JPY', exact: true }))
      }
      await w.type('the amount', field(dialog(page), 'Amount'), '4800')
      await w.type('what it was for', field(dialog(page), 'What was it for?'), 'Ramen')
      await w.tap('Split', button(dialog(page), /^Split equally/))
      for (const name of [/^Siobhán/, /^Jun Tanaka/, /^Bartholomew/, /^Elif/]) await w.tap(`untick ${name.source.slice(1)}`, button(dialog(page), name))
      await w.tap('Add', button(dialog(page), /^Add (expense|¥)/))
      await expect.poll(() => mock.writesTo('rpc/save_expense').length).toBe(1)
      const sent = mock.writesTo('rpc/save_expense')[0].body
      expect(sent.p_expense).toMatchObject({ currency: 'JPY', amount: 4800 })
      expect(sent.p_splits).toHaveLength(4)
      return already ? { note: 'the form opens in yen' } : undefined
    },
  },
  {
    nn: 3,
    id: 'said-paid',
    job: 'Tell the app I paid, before freezing',
    target: '2',
    start: { who: 'priya', url: `${J}/money` },
    async run(w, build) {
      const { page, mock } = w
      if (build === 'now') {
        await w.tap('Settle up', button(page, /^Settle up$/))
        await w.tap('I’ve paid this', button(dialog(page), "I've paid this"))
        await w.tap('Yes, mark as paid', button(dialog(page), 'Yes, mark as paid'))
      } else {
        await w.tap('Record a payment', button(page, 'Record a payment'))
        await w.choose('who was paid', dialog(page).getByRole('combobox', { name: 'Who did you pay?' }), 'Olivia Harrington')
        await w.type('the amount', field(dialog(page), /^Amount/), '1205.45')
        await w.tap('Record payment', button(dialog(page), /^Record/))
      }
      await expect.poll(() => mock.writesTo('rpc/record_payment').length).toBe(1)
      expect(mock.writesTo('rpc/record_payment')[0].body).toMatchObject({ p_to_user: P.olivia, p_amount: 1205.45 })
    },
  },
  {
    nn: 4,
    id: 'my-part',
    job: 'What is my part of this expense?',
    target: '1',
    start: { who: 'priya', url: `${J}/money` },
    async run(w, build) {
      const { page } = w
      await w.tap('the expense', button(page, /Goggles bulk order/))
      if (build === 'now') {
        await w.read('my part', dialog(page).getByText('Your part: £23.63'))
        return
      }
      await expect(dialog(page)).toContainText('Edit expense')
      await expect(dialog(page)).not.toContainText('£23.63')
      return { impossible: 'opening it shows the form, without my part (the list row has it)' }
    },
  },
  {
    nn: 5,
    id: 'accept-place',
    job: 'Accept an offered place',
    target: '3',
    // The fixture has 8 going in 8 places and an offer as well; an offer is made when a place is free, so one more place.
    start: {
      who: 'tom',
      url: J,
      tweak: (mock) => {
        mock.db.trips.find((t) => t.id === D.japow)!.capacity_limit = 9
        mock.db.trip_participants.find((p) => p.trip_id === D.japow && p.user_id === P.tom)!.waitlist_offer_expires_at = at(1.5)
      },
    },
    async run(w, build) {
      const { page, mock } = w
      if (build === 'now') await w.tap('Take the place', button(page, 'Take the place'))
      else {
        await w.tap("There's a place for you", button(page, /^There's a place for you on/))
        await w.tap('I’m in', button(dialog(page), /^I'm in/))
      }
      await w.tap('I understand', dialog(page).getByRole('checkbox', { name: /^I understand/ }))
      await w.tap('confirm', button(dialog(page), build === 'now' ? 'Take the place' : /^I'm in$/))
      await expect.poll(() => mock.db.trip_participants.find((p) => p.trip_id === D.japow && p.user_id === P.tom)!.confirmation_status).toBe('confirmed')
    },
  },
  {
    nn: 6,
    id: 'not-sure',
    job: 'Say "not sure yet"',
    target: '2',
    start: { who: 'nora', url: `/${D.annecy}`, tweak: (mock) => addOpenTrip(mock.db) },
    async run(w, build) {
      const { page, mock } = w
      await w.tap('Not sure', button(page, /^Not sure/))
      if (build === 'before') await w.tap('Just thinking it over', button(dialog(page), /^Just thinking/))
      await w.tap('Save', button(dialog(page), /^(Save|Confirm|Next)/))
      await expect.poll(() => mock.db.trip_participants.find((p) => p.trip_id === D.annecy && p.user_id === P.nora)!.confirmation_status).not.toBe('pending')
    },
  },
  {
    nn: 7,
    id: 'new-trip-asking',
    job: 'New trip that asks who is coming',
    target: '4',
    start: { who: 'marcus', url: '/', tweak: (mock) => answerCreateTrip(mock, 'marcus') },
    async run(w, build) {
      const { page, mock } = w
      await newTripBasics(w)
      if (build === 'now') await expect(dialog(page).getByRole('checkbox', { name: /^Ask people if they're coming/ })).toBeChecked()
      await w.tap('Create trip', button(dialog(page), 'Create trip'))
      if (build === 'before') {
        await w.tap('People', page.getByRole('navigation').getByRole('button', { name: 'People', exact: true }))
        await w.tap('Reply tracking', button(page, /^Reply tracking/))
        await w.tap('switch asking on', dialog(page).getByRole('switch', { name: /^Enable confirmation tracking/ }))
        await w.tap('Save settings', button(dialog(page), 'Save settings'))
      }
      await expect.poll(() => createdTrip(mock).confirmation_enabled).toBe(true)
    },
  },
  {
    nn: 8,
    id: 'remind-everything',
    job: 'Remind one person of everything',
    target: '4, send as it is',
    start: { who: 'olivia', url: J },
    async run(w, build) {
      const { page } = w
      await w.tap('Waiting on', button(page, /^Waiting on \d+/))
      await w.tap('Priya', button(dialog(page), /^Priya Raman/))
      await w.tap('Send a reminder', button(dialog(page), /^Send a reminder$/))
      const message = await dialog(page).getByRole('textbox', { name: 'Message' }).inputValue()
      const items = ['passport', 'vegetarian', 'backcountry', 'summit hut', 'travel insurance', 'flights', 'boot size', 'avalanche', 'Saturday dinner', 'Nozawa', 'Plug adaptor', 'goggles'].filter((word) => message.toLowerCase().includes(word.toLowerCase()))
      await w.tap('copy it', button(dialog(page), build === 'now' ? 'Copy message' : /^Copy for/))
      if (build === 'now') expect(items.length, message).toBeGreaterThan(1)
      else expect(items.length, message).toBe(1)
      const more = /and (\d+) (more|other)/i.exec(message)
      return { note: `the message as offered names ${items.length} of her 12 things${more ? ` and counts ${more[1]} more` : ''}` }
    },
  },
  {
    nn: 9,
    id: 'booking-reference',
    job: 'Find a booking reference, on the trip',
    target: '0, or 3 by search',
    start: { who: 'priya', during: true, url: J },
    async run(w, build) {
      const { page } = w
      if (build === 'now') {
        await w.read('the ski hire reference', page.getByText(/Ref REF-1003/))
        return
      }
      await expect(page.locator('main')).not.toContainText('REF-1003')
      await w.tap('Plan', page.getByRole('navigation').getByRole('button', { name: 'Plan', exact: true }))
      await w.tap('Past days', button(page, /Past days|Earlier/))
      await expect(page.locator('main')).not.toContainText('REF-1003')
      return { impossible: 'the ski hire booking is on neither Today nor the plan' }
    },
  },
  {
    nn: 10,
    id: 'owner-next-trip',
    job: 'The owner to his next trip',
    target: '1',
    start: { who: 'olivia', url: '/' },
    async run(w, build) {
      const { page } = w
      if (build === 'before') await w.tap('the Trips tab of the console', page.getByRole('tab', { name: 'Trips' }))
      await w.tap('Japow 2027', page.getByRole('link', { name: /^Japow 2027/ }))
      await expect(page).toHaveURL(new RegExp(D.japow))
    },
  },
  {
    nn: 11,
    id: 'join',
    job: 'From an invite link to "You\'re in"',
    target: 'fewer; at most 3 fields and the code',
    start: { who: null, url: '/join/LINKCODE1', tweak: (mock) => answerJoin(mock, 'zed') },
    async run(w, build) {
      const { page, mock } = w
      await w.tap('Join this trip', button(page, 'Join this trip'))
      if (build === 'before') await w.tap('Continue (the code, filled in already)', button(page, 'Continue'))
      await w.type('the email address', field(page, /^Email/), 'zed@example.test')
      if (build === 'before') await w.type('the email address again', field(page, /^Confirm email/), 'zed@example.test')
      await w.type('the first name', field(page, /^First name/), 'Zed')
      await w.type('the last name', field(page, /^Last name/), 'Newcomer')
      await w.tap('Send my code', button(page, 'Send my code'))
      await w.type('the 6-digit code', field(page, '6-digit code'), '123456')
      await w.tap('Verify', button(page, /^Verify/))
      await w.read('the welcome', page.getByRole('heading', { name: 'Welcome, Zed' }))
      await w.read('the trip joined', page.getByRole('heading', { name: 'Japow 2027' }))
      expect(mock.db.trip_participants.some((p) => p.trip_id === D.japow && p.user_id === P.zed)).toBe(true)
      if (build === 'now') expect(w.counts.fields).toBeLessThanOrEqual(4)
    },
  },
  {
    nn: 12,
    id: 'invite-link',
    job: 'From "New trip" to an invite link in the share sheet, with places and reply-by',
    target: '7',
    start: { who: 'marcus', url: '/', tweak: (mock) => answerCreateTrip(mock, 'marcus') },
    async run(w, build) {
      const { page, mock } = w
      await page.evaluate(() => Object.assign(navigator, { share: async (data: unknown) => void ((window as unknown as { shared: unknown }).shared = data) }))
      await newTripBasics(w)
      if (build === 'now') {
        await w.type('the places', dialog(page).getByRole('spinbutton', { name: /^Places/ }), '8')
        await w.tap('the offered reply-by date', button(dialog(page), /^Use /))
        await w.tap('Create trip', button(dialog(page), 'Create trip'))
        await w.tap('Invite people', button(page, /^Invite people/))
      } else {
        await w.tap('Create trip', button(dialog(page), 'Create trip'))
        await w.tap('People', page.getByRole('navigation').getByRole('button', { name: 'People', exact: true }))
        await w.tap('Reply tracking', button(page, /^Reply tracking/))
        await w.tap('switch asking on', dialog(page).getByRole('switch', { name: /^Enable confirmation tracking/ }))
        await w.type('the places', dialog(page).getByRole('spinbutton', { name: /^Capacity limit/ }), '8')
        await w.type('the reply-by date', dialog(page).getByLabel(/^Reply-by deadline/), '2027-01-22')
        await w.tap('Save settings', button(dialog(page), 'Save settings'))
        if (await page.getByRole('dialog', { name: 'Reply tracking' }).isVisible()) await w.tap('Close', button(dialog(page), 'Close'))
        await w.tap('Invite someone', button(page, /^Invite someone/))
      }
      await w.tap('Make an invite link', button(dialog(page), 'Make an invite link'))
      await w.tap('Share link', button(dialog(page), 'Share link'))
      await expect.poll(() => page.evaluate(() => (window as unknown as { shared?: unknown }).shared)).toBeTruthy()
      expect(createdTrip(mock)).toMatchObject({ confirmation_enabled: true, capacity_limit: 8 })
      expect(createdTrip(mock).confirmation_deadline).toBeTruthy()
    },
  },
  {
    nn: 13,
    id: 'payee-reminder',
    job: 'A payee: from Money to a ready reminder',
    target: '2',
    start: { who: 'olivia', url: `${J}/money` },
    async run(w, build) {
      const { page } = w
      await w.tap('Settle up', button(page, /^Settle up$/))
      if (build === 'now') {
        await w.tap('Send a reminder (Priya)', button(dialog(page), /^Send a reminder/))
        await expect(dialog(page).getByRole('textbox', { name: 'Message' })).toHaveValue(/Priya.*£1,205\.45/s)
        return
      }
      await expect(dialog(page)).toContainText(/Priya Raman\s*pays you\s*£1,205\.45/)
      await expect(button(dialog(page), /remind/i)).toHaveCount(0)
      return { impossible: 'Settle up has no reminder of any kind' }
    },
  },
  {
    nn: 14,
    id: 'door-code',
    job: 'An organiser gives everybody the door code, before the trip',
    target: 'possible',
    start: {
      who: 'olivia',
      url: J,
      tweak: (mock) => {
        mock.override({ match: (t) => t === 'rpc/get_trip_essentials', body: [] })
        mock.override({ match: (t) => t === 'rpc/save_trip_essential', body: {} })
      },
    },
    async run(w, build) {
      const { page, mock } = w
      if (build === 'now') {
        await w.tap('Add door codes and Wi-Fi', button(page, /door codes/i))
        await w.tap('Add a code or number', button(dialog(page), 'Add a code or number'))
        await w.type('the label', field(dialog(page), 'Label'), 'Front door')
        await w.type('the code', field(dialog(page), 'Code or number'), '4471')
        await w.tap('Save', button(dialog(page), 'Save'))
        await expect.poll(() => mock.writesTo('rpc/save_trip_essential').length).toBe(1)
        return
      }
      await expect(page.locator('main')).toContainText('Organising')
      await expect(page.locator('main')).not.toContainText(/door code|wi-?fi code|codes and/i)
      await w.tap('Organiser tools', button(page, /^Organiser tools/))
      await expect(dialog(page)).not.toContainText(/door code|wi-?fi|codes and/i)
      return { impossible: 'no place for a code; only a note, which everybody on the trip reads, going or not' }
    },
  },
  {
    nn: 15,
    id: 'whom-to-ask',
    job: 'I cannot see payment details: whom do I ask?',
    target: 'possible',
    start: {
      who: 'priya',
      url: `${J}/money`,
      tweak: (mock) => {
        mock.hiddenPayees.add(P.olivia)
        // For the build that reads them from the person's row: nothing there to read either.
        mock.db.users.find((u) => u.id === P.olivia)!.payment_details = null
      },
    },
    async run(w, build) {
      const { page } = w
      await w.tap('Settle up', button(page, /^Settle up$/))
      if (build === 'now') {
        await w.read('whom to ask', dialog(page).getByText("Ask an organiser for Olivia's payment details."))
        return
      }
      // The earlier build has no notion of details kept from somebody: it takes them for never added.
      await w.read('whom to ask', dialog(page).getByText(/hasn't added a way to be paid yet\. Ask them how to pay\./))
      return { note: 'it says she has added none (untrue when they are only kept from me) and to ask her' }
    },
  },
  {
    nn: 16,
    id: 'reminders-off',
    job: 'Turn reminders off without losing payment emails',
    target: 'possible',
    start: {
      who: 'priya',
      url: '/',
      tweak: (mock) => {
        ;(mock.db.users.find((u) => u.id === P.priya) as Record<string, unknown>).personal_emails_enabled = true
        mock.override({ match: (t) => t === 'rpc/set_email_choices', body: { reminders: false, personal: true } })
      },
    },
    async run(w, build) {
      const { page, mock } = w
      await w.tap('Profile', button(page, 'Profile'))
      await w.tap('Emails and reminders', button(dialog(page), /^Emails and reminders/))
      if (build === 'now') {
        await w.tap('Reminders off', dialog(page).getByRole('checkbox', { name: /^Reminders/ }))
        await expect.poll(() => mock.writesTo('rpc/set_email_choices').map((r) => r.body)).toEqual([{ p_reminders: false }])
        return
      }
      await expect(dialog(page)).toContainText('Turning this off stops all of them at once')
      for (const trip of ['Cornwall Surf Week 2027', 'Croatia Sailing 2027', 'Japow 2027']) {
        const box = dialog(page).getByRole('checkbox', { name: trip })
        await w.tap(`reminders off for ${trip}`, box)
        await expect(box).not.toBeChecked()
      }
      return { note: 'one switch per trip (the single switch also stops payment emails); a new trip starts with reminders on' }
    },
  },
  {
    nn: 17,
    id: 'change-expense',
    job: 'Change what an expense cost',
    target: 'one more than before at most',
    extra: 1,
    start: { who: 'priya', url: `${J}/money` },
    async run(w, build) {
      const { page, mock } = w
      await w.tap('the expense', button(page, /Goggles bulk order/))
      if (build === 'now') await w.tap('Edit', button(dialog(page), 'Edit'))
      await w.type('the amount', field(dialog(page), 'Amount'), '190')
      await w.tap('Save changes', button(dialog(page), /^Save/))
      // Both builds stop to say whose debt moves.
      await w.tap('yes, it changes what others owe', button(page.getByRole('dialog', { name: 'This changes what others owe' }), /^(Save|Change|Yes)/))
      await expect.poll(() => mock.writesTo('rpc/save_expense').length, `${build}: ${await dialog(page).innerText().catch(() => 'no sheet')}`).toBe(1)
    },
  },
]

const PHONE = { ...devices['iPhone 13'], viewport: { width: 390, height: 844 }, locale: 'en-GB', timezoneId: 'Europe/London', serviceWorkers: 'block' as const, reducedMotion: 'reduce' as const }

/** A context of its own for one build, with its own mock: nothing is shared between "before" and "now". */
async function inBuild<T>(browser: Browser, build: Build, options: object, body: (page: Page, mock: MockBackend) => Promise<T>): Promise<T> {
  const context = await browser.newContext({ ...PHONE, ...options, baseURL: BUILDS[build] })
  try {
    const mock = new MockBackend()
    await mock.install(context)
    const page = await context.newPage()
    page.setDefaultTimeout(10_000)
    const result = await body(page, mock)
    expect(mock.leaks, 'requests that tried to leave localhost').toEqual([])
    return result
  } finally {
    await context.close()
  }
}

function record(row: Row) {
  mkdirSync(join(OUT, 'rows'), { recursive: true })
  writeFileSync(join(OUT, 'rows', `${String(row.nn).padStart(2, '0')}-${row.id}.json`), JSON.stringify(row, null, 1))
}

const counted = (c: Counts) => ({ taps: c.taps, screens: c.screens, fields: c.fields, scrolls: c.scrolls, path: c.path })

for (const job of JOBS) {
  test(`${job.nn} ${job.id}: ${job.job}`, async ({ browser }) => {
    const sides = {} as Record<Build, Side>
    for (const build of ['before', 'now'] as const) {
      sides[build] = await inBuild(browser, build, {}, async (page, mock) => {
        const { url, ...rest } = job.start
        await start(page, mock, rest)
        const walker = new Walker(page, mock)
        await walker.open(url)
        const outcome = await job.run(walker, build)
        await quiet(page, mock)
        return { ...counted(walker.counts), ...(outcome ?? {}) }
      })
    }
    record({ nn: job.nn, id: job.id, job: job.job, target: job.target, extra: job.extra ?? 0, before: sides.before, now: sides.now })
    expect(sides.now.impossible, 'every job can be done now').toBeUndefined()
    if (!sides.before.impossible) expect(sides.now.taps, `taps now (${sides.now.path.join(' > ')}) against before (${sides.before.path.join(' > ')})`).toBeLessThanOrEqual(sides.before.taps + (job.extra ?? 0))
  })
}

// The service worker is what is under test, and Playwright's WebKit cannot intercept requests once one controls the page: Chromium.
test("18 offline-today: Read today's plan with no signal", async () => {
  const browser = await chromium.launch()
  const sides = {} as Record<Build, Side>
  try {
    for (const build of ['before', 'now'] as const) {
      sides[build] = await inBuild(browser, build, { serviceWorkers: 'allow', defaultBrowserType: undefined }, async (page, mock) => {
        await start(page, mock, { who: 'priya', during: true })
        await page.goto(J)
        await expect(page.getByText('First lifts at Happo-one').first()).toBeVisible()
        await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined))
        // The signal stays until the phone has had the chance to keep the app and the trip, then goes.
        if (build === 'now') await expect
          .poll(
            () =>
              page.evaluate(async () => {
                for (const name of await caches.keys()) if (name.startsWith('trips-app-') && (await caches.match('/index.html', { cacheName: name, ignoreVary: true }))) return 'kept'
                return `not kept: ${(await caches.keys()).join(', ')}`
              }),
            { timeout: 45_000 }
          )
          .toBe('kept')
        await page.waitForTimeout(3_000)
        mock.override({ match: () => true, abort: true })
        await page.context().setOffline(true)
        const opened = await page.reload().then(
          () => true,
          (error: Error) => {
            expect(error.message).toContain('ERR_INTERNET_DISCONNECTED')
            return false
          }
        )
        const none = { taps: 0, screens: 0, fields: 0, scrolls: 0, path: [] as string[] }
        if (build === 'before') {
          expect(opened).toBe(false)
          return { ...none, impossible: 'the browser shows its own "no internet" page' }
        }
        expect(opened).toBe(true)
        await expect(page.getByText('First lifts at Happo-one').first()).toBeVisible({ timeout: 20_000 })
        return { ...none, screens: 1 }
      })
    }
  } finally {
    await browser.close()
  }
  record({ nn: 18, id: 'offline-today', job: "Read today's plan with no signal", target: '0', extra: 0, before: sides.before, now: sides.now })
})
