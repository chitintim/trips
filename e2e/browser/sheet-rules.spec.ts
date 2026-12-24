/** One no-signal banner, the line under a scrolled sheet's title, and toasts that lie over nothing (review 142, 5.1, 5.3, 6.3). */
import { test, expect } from '../support/test'
import { openScreen } from '../design/prepare'
import { SCREENS } from '../design/screens'

test.use({ viewport: { width: 390, height: 844 }, locale: 'en-GB', timezoneId: 'Europe/London', contextOptions: { reducedMotion: 'reduce' }, serviceWorkers: 'block' })
// eslint-disable-next-line no-empty-pattern -- only the test info is needed
test.beforeEach(({}, info) => {
  test.skip(info.project.name === 'chromium-desktop', 'these are phone screens')
})

const screen = (nn: number) => SCREENS.find((s) => s.nn === nn)!

/** Elements in view that themselves say "No signal". */
const said = () =>
  [...document.querySelectorAll<HTMLElement>('body *')].filter(
    (el) => [...el.childNodes].some((n) => n.nodeType === 3 && /No signal/.test(n.textContent ?? '')) && el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible' && !el.closest('.sr-only')
  ).length

// 192 keeps a line of its own on the page behind the sheet, and 245 to 248 one in the sheet: their packages' words.
const OWN_WORDS: Record<number, string> = { 192: '@X3', 245: '@X2', 247: '@X2', 248: '@X2' }

for (const nn of [191, 192, 212, 213, 214, 232, 243, 244, 245, 246, 247, 248]) {
  test(`${nn}: "No signal" is said once, by the top layer ${OWN_WORDS[nn] ?? ''}`.trim(), async ({ page, mock }) => {
    test.skip(!screen(nn) || !!screen(nn).impossible, 'not in the list')
    await openScreen(page, mock, screen(nn))
    expect(await page.evaluate(said)).toBe(1)
    const sheet = page.getByRole('dialog')
    if ((await sheet.count()) !== 1) return
    const top = () => page.evaluate(() => Math.round(document.querySelector('main')!.getBoundingClientRect().top + window.scrollY))
    const before = await top()
    await sheet.getByRole('button', { name: 'Close', exact: true }).click()
    // A form with something typed asks before it closes: nothing more to see there.
    if (await sheet.count()) return
    expect(await top()).toBe(before)
    expect(await page.evaluate(said)).toBe(1)
  })
}

// Long sheets: a form, the assistant, the trip menu.
for (const nn of [57, 77, 306]) {
  test(`${nn}: a sheet opens at its top, and a line marks the edge once it is scrolled`, async ({ page, mock }) => {
    await page.setViewportSize({ width: 390, height: 560 })
    await openScreen(page, mock, screen(nn))
    const panel = page.locator('[data-sheet-panel]').last()
    const read = () =>
      panel.evaluate((p) => {
        const body = p.querySelector<HTMLElement>('[data-sheet-body]')!
        const banner = p.querySelector<HTMLElement>('[data-sheet-banner]')!
        return { scrolls: body.scrollHeight > body.clientHeight + 40, at: body.scrollTop, clear: body.firstElementChild!.getBoundingClientRect().top >= banner.getBoundingClientRect().bottom - 0.5, line: getComputedStyle(banner, '::after').height }
      })
    const rest = await read()
    expect(rest.scrolls, 'the sheet has something to scroll').toBe(true)
    expect([rest.at, rest.clear, rest.line === '1px']).toEqual([0, true, false])
    await panel.locator('[data-sheet-body]').evaluate((b) => (b.scrollTop = 40))
    await expect.poll(async () => (await read()).line).toBe('1px')
  })
}

for (const nn of [226, 255, 306, 349]) {
  test(`${nn}: one toast, clear of the sheet's title and buttons`, async ({ page, mock }) => {
    await openScreen(page, mock, screen(nn))
    const found = await page.evaluate(() => {
      const toasts = [...document.querySelectorAll<HTMLElement>('.toast-stack > * > *')].filter((t) => t.textContent && t.getClientRects().length)
      const sheet = [...document.querySelectorAll<HTMLElement>('[data-sheet-panel]')].pop()
      const overlapped = toasts.flatMap((t) => {
        const a = t.getBoundingClientRect()
        return [...(sheet?.querySelectorAll<HTMLElement>('[data-sheet-header], button') ?? [])]
          .filter((el) => {
            const b = el.getBoundingClientRect()
            return b.width > 1 && a.left < b.right && b.left < a.right && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5
          })
          .map((el) => (el.textContent || el.getAttribute('aria-label') || 'header').slice(0, 30))
      })
      return { toasts: toasts.length, sheet: !!sheet, overlapped }
    })
    expect(found.toasts).toBeLessThanOrEqual(1)
    expect(found.overlapped).toEqual([])
  })
}
