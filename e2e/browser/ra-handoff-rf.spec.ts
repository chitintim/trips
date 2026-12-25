/** Review 161, SHOULD-FIX 4 and 6, on the join and sign-up pages. */
import { expect, test } from '../support/test'
import { tabTo } from '../support/keyboard'
import { openScreen } from '../design/prepare'
import { SCREENS } from '../design/screens'

const screen = (nn: number) => SCREENS.find((s) => s.nn === nn)!

test('"Read more" is wholly above the pinned foot when it has the keyboard', async ({ page, mock }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await openScreen(page, mock, screen(171))
  const more = page.getByRole('button', { name: 'Read more' })
  expect(await tabTo(page, more)).toBeGreaterThan(0)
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
