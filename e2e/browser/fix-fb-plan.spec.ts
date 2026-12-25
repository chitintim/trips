/** Plan > Days at large text (review 128 B1): what sticks takes a fair share of the screen at most, no word is broken, and every row can be reached. */
import type { Page } from '@playwright/test'
import { test, expect, sessionPage } from './w-today-helpers'
import { D, P } from '../support/fixtures/design/db'

const textSize = (page: Page, percent: number) =>
  page.addInitScript((pc) => document.addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style')
    style.textContent = `html{font-size:${pc}% !important}`
    document.head.appendChild(style)
  }), percent)

/** Height of each day heading, whether it sticks, and any word of it split over two lines. */
const headings = (page: Page) =>
  page.locator('[data-plan-day-header]').evaluateAll((els) =>
    els.map((el) => {
      const broken: string[] = []
      const walk = document.createTreeWalker(el.querySelector('h2')!, NodeFilter.SHOW_TEXT)
      while (walk.nextNode()) {
        const node = walk.currentNode as Text
        for (const m of node.data.matchAll(/[^\s-]+/g)) {
          const range = document.createRange()
          range.setStart(node, m.index)
          range.setEnd(node, m.index + m[0].length)
          if (new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1) broken.push(m[0])
        }
      }
      return { height: Math.round(el.getBoundingClientRect().height), sticky: getComputedStyle(el).position === 'sticky', broken }
    })
  )

/** Share of the window that stuck bars (header, Plan control, one day heading) can take at once. */
const stuckShare = (page: Page) =>
  page.evaluate(() => {
    const tall = (sel: string) => Math.max(0, ...[...document.querySelectorAll<HTMLElement>(sel)].filter((e) => getComputedStyle(e).position === 'sticky').map((e) => e.getBoundingClientRect().height))
    return (tall('[data-trip-header]') + tall('[data-plan-lens-bar]') + tall('[data-plan-day-header]')) / innerHeight
  })

/**
 * What has the focus, once the page has come to rest. WebKit scrolls to what takes the focus on a later turn of the page, so a look made straight
 * after the key can be at where it was before the scroll. `hidden` names a control that is still wholly behind a stuck bar (or off the screen) after
 * the page stopped moving and two more seconds.
 */
const focusAtRest = (page: Page) =>
  page.evaluate(async () => {
    const turn = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done, 0)))
    const el = document.activeElement as HTMLElement
    if (!el.closest('main')) return { inMain: false, hidden: null }
    const where = () => `${scrollY} ${Math.round(el.getBoundingClientRect().top)}`
    for (let last = '', same = 0, n = 0; same < 4 && n < 120; n++) {
      await turn()
      same = where() === last ? same + 1 : 0
      last = where()
    }
    const behind = () => {
      const r = el.getBoundingClientRect()
      for (let y = r.top + 2; y < r.bottom; y += 4) {
        const at = document.elementFromPoint(r.left + Math.min(20, r.width / 2), y)
        if (at && el.contains(at)) return null
      }
      const over = document.elementFromPoint(r.left + Math.min(20, r.width / 2), Math.min(innerHeight - 2, r.top + r.height / 2))
      return `${el.getAttribute('aria-label') ?? el.textContent?.slice(0, 30)} [${Math.round(r.top)}..${Math.round(r.bottom)} of ${innerHeight}, scrolled ${Math.round(scrollY)}, under ${over?.closest('nav,[data-plan-day-header],[data-plan-lens-bar],[data-trip-header]')?.outerHTML.slice(0, 40)}]`
    }
    let hidden = behind()
    for (const end = performance.now() + 2000; hidden && performance.now() < end; hidden = behind()) await turn()
    return { inMain: true, hidden }
  })

for (const [width, height] of [[320, 568], [390, 844]] as const) {
  for (const size of [100, 150, 200]) {
    test(`Plan > Days at ${width}x${height} with ${size}% text: headings stay small or scroll away, and every row can be tapped`, async ({ page, mock, isMobile, browserName }, info) => {
      test.skip(!isMobile, 'phone widths')
      test.setTimeout(60_000)
      await page.setViewportSize({ width, height })
      const p = await sessionPage(page, mock, P.olivia)
      await textSize(p, size)
      await p.goto(`/${D.japow}/plan`)
      await p.getByRole('tab', { name: 'Days' }).click()
      await expect(p.locator('[data-plan-day-header]').first()).toBeVisible()
      await p.waitForLoadState('networkidle')

      await expect.poll(async () => (await headings(p)).filter((h) => h.sticky && h.height > height * 0.25)).toEqual([])
      const measured = await headings(p)
      const tallest = Math.max(...measured.map((h) => h.height))
      info.annotations.push({ type: 'heading', description: `tallest ${tallest}px, sticky ${measured.filter((h) => h.sticky).length}/${measured.length}` })
      console.log(`HEADING ${width}x${height} ${size}%: tallest ${tallest}px, sticky ${measured.filter((h) => h.sticky).length}/${measured.length}, stack ${(await stuckShare(p)).toFixed(2)}`)
      expect(measured.flatMap((h) => h.broken)).toEqual([])
      expect(tallest, 'a heading with its buttons under it is still shorter than half the screen').toBeLessThanOrEqual(height * 0.5)
      expect(await stuckShare(p)).toBeLessThanOrEqual(0.3)

      // Each row and each heading button, brought to the middle of the screen, is what a tap there would hit.
      const targets = p.locator('section:has(> [data-plan-day-header]) [data-row] > button, [data-plan-day-header] button, [data-plan-lens-bar] button')
      const count = await targets.count()
      expect(count).toBeGreaterThan(5)
      const covered: string[] = []
      for (let i = 0; i < count; i++) {
        const bad = await targets.nth(i).evaluate((el) => {
          el.scrollIntoView({ block: 'center', behavior: 'instant' })
          const r = el.getBoundingClientRect()
          const at = document.elementFromPoint(r.left + r.width / 2, Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2)))
          const inside = r.left >= -0.5 && r.right <= innerWidth + 0.5
          return at && el.contains(at) && inside ? null : `${el.getAttribute('aria-label') ?? el.textContent?.slice(0, 30)} [${Math.round(r.top)}..${Math.round(r.bottom)} x${Math.round(r.left)}..${Math.round(r.right)} hit ${at?.tagName} ${at?.className} ${at?.textContent?.slice(0, 30)}]`
        })
        if (bad) covered.push(bad)
      }
      expect(covered).toEqual([])

      // Tabbing through, nothing with the focus is wholly behind a stuck bar. WebKit on a Mac reaches links and buttons with Option-Tab only.
      await p.evaluate(() => window.scrollTo(0, 0))
      const tab = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab'
      const hidden: string[] = []
      let reached = 0
      for (let i = 0; i < 30; i++) {
        await p.keyboard.press(tab)
        const at = await focusAtRest(p)
        if (at.inMain) reached++
        if (at.hidden) hidden.push(at.hidden)
      }
      expect(reached, 'the keyboard went through the page').toBeGreaterThan(10)
      expect(hidden).toEqual([])
    })
  }
}
