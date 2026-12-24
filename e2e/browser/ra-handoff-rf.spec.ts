/** Review 161, SHOULD-FIX 4 and 6, on the join and sign-up pages. */
import { expect, test } from '../support/test'
import { openScreen } from '../design/prepare'
import { SCREENS } from '../design/screens'

const screen = (nn: number) => SCREENS.find((s) => s.nn === nn)!

test('"Read more" is wholly above the pinned foot when it has the keyboard', async ({ page, mock, browserName }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await openScreen(page, mock, screen(171))
  const more = page.getByRole('button', { name: 'Read more' })
  for (let i = 0; i < 20 && !(await more.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab')
  await expect(more).toBeFocused()
  const gap = await more.evaluate((e) => document.querySelector('[data-join-foot]')!.getBoundingClientRect().top - e.getBoundingClientRect().bottom)
  expect(gap).toBeGreaterThanOrEqual(0)
})

test('nothing on the sign-up page is cut at 320 and 200%', async ({ page, mock }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => document.documentElement.style.setProperty('font-size', '200%', 'important')))
  await openScreen(page, mock, screen(175))
  for (const words of ['Your picture', "This is how you'll appear to others"]) {
    const over = await page.getByText(words, { exact: true }).evaluate((el) => {
      let a = el.parentElement!
      while (getComputedStyle(a).overflowX !== 'hidden') a = a.parentElement!
      return Math.round(el.getBoundingClientRect().right - a.getBoundingClientRect().right)
    })
    expect(over, words).toBeLessThanOrEqual(0)
  }
})
