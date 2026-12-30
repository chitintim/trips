/**
 * Every form of the capture list that opens with something still to be filled in (142, 1.5): its main button is filled exactly as when complete (a red
 * outline for what cannot be undone), the line saying what is missing is there before any tap, and a tap goes to what is missing without saving.
 *
 * Sign-in, sign-up and reset give their button no line, because a password manager fills the boxes without telling the page (e2e/browser/auth.spec.ts).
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
  { nn: 72, button: /^Add to-do$/, line: 'Add a title.', complete: (p) => box(p, 'Title').fill('Book the bus') },
  { nn: 74, button: /^Save travel$/, line: 'Add an arrival or departure date.', complete: (p) => top(p).getByLabel('Arrive on').fill('2027-01-24') },
  { nn: 81, button: /^Post$/, line: 'Write a message first.', complete: (p) => box(p, 'Message').fill('Bring goggles') },
  { nn: 86, button: /^Add booking$/, line: 'Say what you booked.', complete: (p) => box(p, /What did you book/).fill('Minibus') },
  { nn: 106, button: /^Delete for ever$/, line: "Type the trip's name to confirm.", danger: true, complete: (p) => box(p, /to confirm/).fill('Croatia Sailing 2027') },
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
  const out = colour === of('--action') ? 'filled' : colour === of('--danger') ? 'red' : 'outlined'
  probe.remove()
  return out
}

/** The button's look and the line under it, with WCAG contrasts against what is really behind each. */
const look = (el: Element) => {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
  const lum = (colour: string) => {
    ctx.fillStyle = colour
    ctx.fillRect(0, 0, 1, 1)
    const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const ratio = (a: string, b: string) => {
    const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m)
    return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100
  }
  const behindOf = (node: Element) => {
    let behind = node.parentElement
    while (behind && getComputedStyle(behind).backgroundColor === 'rgba(0, 0, 0, 0)') behind = behind.parentElement
    return getComputedStyle(behind ?? document.body).backgroundColor
  }
  const s = getComputedStyle(el)
  const line = (el.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)).find((n) => n?.textContent)
  return {
    same: [s.backgroundColor, s.color, `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`, s.opacity],
    fill: ratio(s.backgroundColor, behindOf(el)),
    words: ratio(s.color, s.backgroundColor),
    opacity: s.opacity,
    line: line ? { contrast: ratio(getComputedStyle(line).color, behindOf(line)), gap: Math.round(line.getBoundingClientRect().top - el.getBoundingClientRect().bottom) } : null,
  }
}

/** Buttons that are soft teal and are not a chosen thing: none may be. */
const softButtons = () => {
  const probe = document.body.appendChild(document.createElement('i'))
  probe.style.backgroundColor = 'var(--action-soft)'
  const soft = getComputedStyle(probe).backgroundColor
  probe.remove()
  return [...document.querySelectorAll('button')]
    .filter((b) => !b.matches('.chip, [role="tab"], [role="radio"], [role="checkbox"], [role="option"], [aria-pressed], [aria-current]') && !b.closest('[role="radiogroup"], .rounded-card.outline'))
    .filter((b) => b.hasAttribute('data-tonal') || getComputedStyle(b).backgroundColor === soft)
    .map((b) => (b.textContent ?? '').trim())
}

const scoped = async (page: Page) => ((await page.getByRole('dialog').count()) > 0 ? top(page) : page.locator('body'))

for (const scheme of ['light', 'dark'] as const) {
  for (const form of FORMS) {
    test(`${form.nn} ${scheme}: filled while incomplete exactly as when complete, with what is missing under it`, async ({ page, mock }) => {
      await page.emulateMedia({ colorScheme: scheme })
      await openScreen(page, mock, SCREENS.find((s) => s.nn === form.nn)!)
      const scope = await scoped(page)
      const button = scope.getByRole('button', { name: form.button }).last()
      await expect.poll(() => button.evaluate(paint)).toBe(form.danger ? 'outlined' : 'filled')
      await expect(scope.getByText(form.line).first()).toBeVisible()
      if (form.danger) await expect(top(page).getByRole('button', { name: 'Keep it', exact: true })).toBeVisible()
      expect(await page.evaluate(softButtons)).toEqual([])
      const before = await button.evaluate(look)
      await expect(button).toBeEnabled()
      expect(before.opacity).toBe('1')
      if (!form.danger) {
        expect(before.fill).toBeGreaterThanOrEqual(4.5)
        expect(before.words).toBeGreaterThanOrEqual(4.5)
      }
      expect(before.line!.contrast).toBeGreaterThanOrEqual(4.5)
      expect(before.line!.gap).toBeLessThanOrEqual(8)

      await form.complete(page)
      await expect.poll(() => button.evaluate((el) => `${el.textContent} | ${el.parentElement!.textContent}`)).not.toContain(form.line)
      await expect.poll(() => button.evaluate(paint)).toBe(form.danger ? 'red' : 'filled')
      if (!form.danger) {
        await page.mouse.move(0, 0)
        await expect.poll(async () => (await button.evaluate(look)).same).toEqual(before.same)
      }
    })
  }
}

for (const form of FORMS) {
  // 59's shares have no field for the button to name yet: the editor's package gives it one.
  test(`${form.nn}: a tap while incomplete saves nothing and goes to what is missing`, async ({ page, mock }) => {
    await openScreen(page, mock, SCREENS.find((s) => s.nn === form.nn)!)
    const scope = await scoped(page)
    const button = scope.getByRole('button', { name: form.button }).last()
    const writes: string[] = []
    page.on('request', (r) => {
      // my_dashboard and get_trip_essentials are reads sent as POSTs: one refreshed in the background saves nothing.
      if (r.method() !== 'GET' && r.method() !== 'HEAD' && /\/(rest|functions|auth|storage)\/v1\//.test(r.url()) && !/\/rpc\/(my_dashboard|get_trip_essentials)$/.test(r.url())) writes.push(`${r.method()} ${r.url()}`)
    })
    await button.click()
    // The reason under the button is an alert now.
    await expect(button.locator('xpath=..').getByRole('alert')).toHaveText(new RegExp(form.line))
    // And the only one. 59 also has the editor's own alert on the shares (the editor's package owns that line).
    if (form.nn !== 59) await expect(scope.getByRole('alert').filter({ hasText: form.line })).toHaveCount(1)
    await expect
      .poll(() =>
        page.evaluate(() => {
          const at = document.activeElement as HTMLElement
          const r = at.getBoundingClientRect()
          return at.matches('input, select, textarea, button, [role="radio"], [role="checkbox"]') && !at.matches('[type="submit"]') && r.top >= 0 && r.bottom <= window.innerHeight
        })
      )
      .toBe(true)
    expect(writes).toEqual([])
  })
}
