/**
 * At most one main action on any screen or sheet: every screen and state the design capture visits (e2e/design/screens.ts), scrolled to the top and to
 * the end, light and dark, at 390, 320 and 1280, judged by what is painted (filledSweep in e2e/design/measure.ts; its own cases are in sweep.pw.ts).
 * On the way, every screen of the Japow trip must count its places the same way.
 */
import type { Page } from '@playwright/test'
import { test, expect } from '../support/test'
import { openScreen } from '../design/prepare'
import { SCREENS } from '../design/screens'
import { filledSweep, judged, type PaintedButton } from '../design/measure'
import { D } from '../support/fixtures/design/db'

const WIDTHS = [
  { width: 390, height: 844 },
  { width: 320, height: 844 },
  { width: 1280, height: 800 },
]

/** The window and every box that scrolls, to one end. */
const scrollAll = (page: Page, end: boolean) =>
  page.evaluate((toEnd) => {
    for (const el of [document.scrollingElement!, ...document.querySelectorAll('body *')]) {
      if (el === document.scrollingElement || (el.scrollHeight > el.clientHeight && /(auto|scroll)/.test(getComputedStyle(el).overflowY))) el.scrollTop = toEnd ? el.scrollHeight : 0
    }
  }, end)

const frames = (page: Page) => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))

interface State {
  at: string
  found: PaintedButton[]
}

/** The buttons of one screen in every state, from one visit: the window and the colour scheme change under it. */
async function sweep(page: Page): Promise<State[]> {
  const states: State[] = []
  for (const size of WIDTHS) {
    await page.setViewportSize(size)
    await page.waitForTimeout(150)
    for (const end of [false, true]) {
      await scrollAll(page, end)
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme })
        await frames(page)
        states.push({ at: `${size.width} ${colorScheme}, ${end ? 'end' : 'top'}`, found: await page.evaluate(filledSweep) })
      }
    }
  }
  return states
}

const tooMany = (states: State[]) => states.filter((s) => judged(s.found).length > 1).map((s) => `${s.at}: ${judged(s.found).join(' | ')}`)

/** Every "8 of 8 places", "places left of 8" on the page. Japow has 8 places and 8 people going, wherever it is said. */
const otherPlaceCounts = (page: Page) =>
  page.evaluate(() => {
    const text = document.body.innerText.replace(/\s+/g, ' ')
    return [
      ...[...text.matchAll(/(\d+) of (\d+) places/g)].filter((m) => m[1] !== '8' || m[2] !== '8'),
      ...[...text.matchAll(/places? left of (\d+)/g)].filter((m) => m[1] !== '8'),
      ...[...text.matchAll(/invited for (\d+) places/g)].filter((m) => m[1] !== '8'),
    ].map((m) => m[0])
  })

test.describe('one filled button at most', () => {
  test.use({ viewport: WIDTHS[0], locale: 'en-GB', timezoneId: 'Europe/London', contextOptions: { reducedMotion: 'reduce' }, serviceWorkers: 'block' })
  // eslint-disable-next-line no-empty-pattern -- only the test info is needed
  test.beforeEach(({}, info) => {
    test.skip(info.project.name !== 'chromium-phone', 'what is filled does not depend on the engine: one phone pass is enough')
  })

  for (const screen of SCREENS) {
    test(`${screen.nn} ${screen.screen} ${screen.state} (${screen.viewer})`, async ({ page, mock }) => {
      await openScreen(page, mock, screen)
      if (screen.url.includes(D.japow) && !screen.otherPlaces) expect.soft(await otherPlaceCounts(page), 'places on the Japow trip').toEqual([])
      const states = await sweep(page)
      expect(tooMany(states)).toEqual([])
    })
  }

  // A full trip and no reply yet: "I'd still like to come" is the thing to do there, so it is filled.
  for (const nn of [12, 39]) {
    test(`${nn}: exactly one filled button on a full trip`, async ({ page, mock }) => {
      await openScreen(page, mock, SCREENS.find((s) => s.nn === nn)!)
      const top = judged(await page.evaluate(filledSweep))
      expect(top, top.join(' | ')).toHaveLength(1)
    })
  }

  // After a scan two actions compete, and the filled one can be scrolled away while the other is pinned. What is painted: one filled button, "Itemise".
  // 130 changed how it is split before scanning, which answers the question: "Add" is the one, and the items are a row.
  for (const [nn, name] of [[60, /^Itemise/], [130, /^Add /]] as const) {
    test(`${nn}: after a scan the one filled button is ${name.source}, at the top and at the end`, async ({ page, mock }) => {
      await openScreen(page, mock, SCREENS.find((s) => s.nn === nn)!)
      for (const { at, found } of await sweep(page)) {
        const top = judged(found)
        expect(top, `${at}: ${top.join(' | ')}`).toHaveLength(1)
        expect(top[0], at).toMatch(name)
      }
    })
  }

  // The step after a scan is choosing how to split it (60: "Itemise" filled, "Split the total equally" beside it). What each way leads to, and the
  // question a currency change raises on the way, keep to the same rule.
  test('60, then on: each way out of the choice has at most one filled button, and ends in one', async ({ page, mock }) => {
    test.slow()
    await openScreen(page, mock, SCREENS.find((s) => s.nn === 60)!)
    const d = page.getByRole('dialog').last()
    const one = async (name: RegExp | null) => {
      await page.setViewportSize(WIDTHS[0])
      for (const { at, found } of await sweep(page)) {
        const top = judged(found)
        expect(top.length, `${at}: ${top.join(' | ')}`).toBeLessThanOrEqual(1)
        if (name) expect(top.join(' | '), at).toMatch(name)
      }
      await page.setViewportSize(WIDTHS[0])
    }
    await d.getByRole('button', { name: 'Split the total equally' }).click()
    await expect(d.locator('button[type="submit"]')).toHaveText(/^Add ¥/)
    // Not complete, "Add" is filled all the same and names what is missing.
    const title = d.getByRole('textbox', { name: 'What was it for?' })
    const was = await title.inputValue()
    await title.fill('')
    await expect(d.locator('button[type="submit"]')).toHaveAttribute('data-incomplete', '')
    await title.fill(was)
    await expect(d.locator('button[type="submit"]')).not.toHaveAttribute('data-incomplete', '')
    await page.mouse.move(0, 0)
    await one(/^Add ¥/)
    // The currency question: its answers are equal and unfilled; "Add" waits, incomplete.
    await d.getByRole('button', { name: /^Currency: JPY/ }).click()
    await d.getByRole('textbox', { name: 'Search currency' }).fill('GBP')
    await d.getByRole('button', { name: /^GBP/ }).last().click()
    await expect(d.getByRole('group', { name: /^(Is this expense in|This can't be in|These amounts are|This amount is)/ })).toBeVisible()
    await page.mouse.move(0, 0)
    await one(null)
    await d.getByRole('button', { name: /^Use ¥/ }).click()
    await d.getByRole('button', { name: /^Itemise · / }).click()
    await expect(d.getByRole('button', { name: 'Save, then who had what' })).toBeVisible()
    await page.mouse.move(0, 0)
    // Nobody is chosen yet, so it cannot be saved: what is `disabled` is grey, never a faded fill. The editor's package says why, through `blocked`.
    await expect(d.getByRole('button', { name: 'Save, then who had what' })).toBeDisabled()
    await one(null)
  })
})
