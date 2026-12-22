/**
 * Every form of the capture list that opens with something still to be filled in: its main button is tonal (a red outline for what cannot be undone), the
 * line saying what is missing is there before any tap, and once it is filled in the same button is filled. Sign-in, sign-up and reset are not here: a
 * password manager fills them without telling the page, and a button that waits for the page to know would refuse the first tap.
 */
import type { Page } from '@playwright/test'
import { test, expect } from '../support/test'
import { openScreen } from './prepare'
import { SCREENS } from './screens'

test.use({ viewport: { width: 390, height: 844 }, locale: 'en-GB', timezoneId: 'Europe/London', contextOptions: { reducedMotion: 'reduce' }, serviceWorkers: 'block' })
// eslint-disable-next-line no-empty-pattern -- only the test info is needed
test.beforeEach(({}, info) => {
  test.skip(info.project.name === 'chromium-desktop', 'these are phone screens')
})

const top = (page: Page) => page.getByRole('dialog').last()
const box = (page: Page, name: string | RegExp) => top(page).getByRole('textbox', { name }).first()

const FORMS: Array<{ nn: number; button: RegExp; line: string; done?: RegExp; danger?: boolean; complete: (page: Page) => Promise<void> }> = [
  { nn: 30, button: /^Ask the group$/, line: 'Add a question.', complete: async (p) => {
    await box(p, /^Question/).fill('Where shall we eat?')
    await box(p, /^Options/).fill('Izakaya\nRamen')
  } },
  { nn: 31, button: /^Add to plan$/, line: 'Add a title.', complete: (p) => box(p, /^What/).fill('Onsen') },
  {
    nn: 57,
    button: /^Add (?!to)/,
    line: 'Enter an amount greater than 0',
    complete: async (p) => {
      await box(p, 'Amount').fill('1200')
      await box(p, /What was it for/).fill('Lift pass')
    },
  },
  {
    nn: 59,
    button: /^Add (?!to)/,
    line: 'still to share out',
    complete: async (p) => {
      for (const share of await top(p).getByRole('textbox', { name: /^Amount for / }).all()) await share.fill('2300')
    },
  },
  {
    nn: 65,
    button: /^Record (payment|that)/,
    line: 'Choose who you paid.',
    complete: async (p) => {
      await top(p).getByRole('combobox', { name: /Who did you pay/ }).selectOption({ index: 1 })
      await box(p, /^Amount/).fill('10')
      await expect(box(p, /^Amount/)).toHaveValue('10')
    },
  },
  { nn: 72, button: /^Add to-do$/, line: 'Add a title.', complete: (p) => box(p, 'Title').fill('Book the bus') },
  { nn: 74, button: /^Save travel$/, line: 'Add an arrival or departure date.', complete: (p) => top(p).getByLabel('Arrive on').fill('2027-01-24') },
  { nn: 81, button: /^Post$/, line: 'Write a message first.', complete: (p) => box(p, 'Message').fill('Bring goggles') },
  { nn: 86, button: /^Track booking$/, line: 'Say what you booked.', complete: (p) => box(p, /What did you book/).fill('Minibus') },
  { nn: 106, button: /^Delete for ever$/, line: "Type the trip's name to confirm.", danger: true, complete: (p) => box(p, /to confirm/).fill('Japow 2027') },
  { nn: 109, button: /^Delete my account$/, line: 'Type the words above to confirm.', danger: true, complete: (p) => box(p, /to confirm/).fill('delete my account') },
  {
    nn: 114,
    button: /^Next$/,
    line: 'Give the trip a name and say where it is.',
    complete: async (p) => {
      await box(p, /^Trip name/).fill('Kyoto')
      await box(p, /^Location/).fill('Kyoto')
    },
  },
  { nn: 115, button: /^Send reset link$/, line: 'Enter your email.', complete: (p) => p.getByRole('textbox', { name: /^Email/ }).fill('someone@example.test') },
]

/** What the button is painted with, against the app's own action and danger colours. */
const paint = (el: Element) => {
  const probe = document.body.appendChild(document.createElement('i'))
  const of = (name: string) => {
    probe.style.backgroundColor = `var(${name})`
    return getComputedStyle(probe).backgroundColor
  }
  const colour = getComputedStyle(el).backgroundColor
  const out = colour === of('--action') ? 'filled' : colour === of('--danger') ? 'red' : el.hasAttribute('data-tonal') ? 'tonal' : 'outlined'
  probe.remove()
  return out
}

for (const form of FORMS) {
  test(`${form.nn}: tonal with what is missing, then filled`, async ({ page, mock }) => {
    await openScreen(page, mock, SCREENS.find((s) => s.nn === form.nn)!)
    const inSheet = (await page.getByRole('dialog').count()) > 0
    const button = (inSheet ? top(page) : page.locator('body')).getByRole('button', { name: form.button }).last()
    await expect.poll(() => button.evaluate(paint)).toBe(form.danger ? 'outlined' : 'tonal')
    await expect((inSheet ? top(page) : page.locator('body')).getByText(form.line).first()).toBeVisible()
    if (form.danger) await expect(top(page).getByRole('button', { name: 'Cancel', exact: true })).toBeVisible()
    await form.complete(page)
    await expect.poll(() => button.evaluate((el) => `${el.textContent} | ${el.parentElement!.textContent}`)).not.toContain(form.line)
    await expect.poll(() => button.evaluate(paint)).toBe(form.danger ? 'red' : 'filled')
  })
}
