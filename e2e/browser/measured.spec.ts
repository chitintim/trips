/** Faults the picture review claimed and measuring the page confirmed (report 162 "needs a look"), on the capture's own screens. */
import type { Page } from '@playwright/test'
import { test, expect } from '../support/test'
import type { MockBackend } from '../support/mock'
import { openScreen } from '../design/prepare'
import { SCREENS } from '../design/screens'

// eslint-disable-next-line no-empty-pattern
test.beforeEach(({}, info) => test.skip(info.project.name !== 'chromium-phone', 'layout, measured once'))

const open = (page: Page, mock: MockBackend, nn: number, textSize?: undefined) => {
  const screen = SCREENS.find((s) => s.nn === nn)!
  return openScreen(page, mock, { ...screen, textSize: textSize ?? screen.textSize })
}

/** Selects whose chosen words do not fit in them. */
const cutSelects = (page: Page) =>
  page.locator('select:visible').evaluateAll((all) =>
    (all as HTMLSelectElement[]).flatMap((el) => {
      const s = getComputedStyle(el)
      const canvas = document.createElement('canvas').getContext('2d')!
      canvas.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`
      const text = el.selectedOptions[0]?.text ?? ''
      return canvas.measureText(text).width > el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) + 1 ? [text] : []
    })
  )

for (const [nn, what] of [[88, 'the assistant switches'], [313, 'the currency of a new trip']] as const) {
  for (const width of [390, 320]) {
    test(`${what} show their words whole at ${width}`, async ({ page, mock }) => {
      await page.setViewportSize({ width, height: 844 })
      await open(page, mock, nn)
      await expect.poll(() => cutSelects(page)).toEqual([])
    })
  }
}

test('at 200% text on a small phone a message keeps a readable width', async ({ page, mock }) => {
  await open(page, mock, 99)
  await page.setViewportSize({ width: 320, height: 568 })
  await page.addStyleTag({ content: 'html{font-size:200% !important}' })
  const words = page.locator('.toast-stack p').first()
  await expect(words).toBeVisible()
  await expect.poll(async () => (await words.boundingBox())!.width).toBeGreaterThanOrEqual(180)
})

test('the headline "more than you owe" does not leave one word on its own line', async ({ page, mock }) => {
  await open(page, mock, 406)
  const heading = page.locator('main h2').first()
  await expect(heading).toContainText("You've sent")
  const last = await heading.evaluate((h) => {
    const range = document.createRange()
    const walker = document.createTreeWalker(h, NodeFilter.SHOW_TEXT)
    const lines = new Map<number, string[]>()
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      for (const word of n.textContent!.matchAll(/\S+/g)) {
        range.setStart(n, word.index!)
        range.setEnd(n, word.index! + word[0].length)
        const top = Math.round(range.getBoundingClientRect().top)
        lines.set(top, [...(lines.get(top) ?? []), word[0]])
      }
    }
    return [...lines.values()].pop()!.length
  })
  expect(last).toBeGreaterThan(1)
})

test('a title that only takes the focus to be read out has no ring round it', async ({ page, mock }) => {
  await open(page, mock, 2)
  const title = page.getByRole('heading', { level: 1 })
  await expect(title).toBeFocused()
  expect(await title.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('none')
})
