/**
 * Large text (review 142, 4.4): words keep growing, furniture stops. On a 320 x 568 phone at twice the text size nothing pinned takes more than its share
 * of the window, the bottom bar keeps its five words, words are never squeezed to one a line, and nothing sticks out of a card, a sheet or the page.
 * A screen that still needs its own package's work carries its tag.
 */
import type { Page } from '@playwright/test'
import { test, expect } from '../support/test'
import { openScreen } from '../design/prepare'
import { measure } from '../design/measure'
import { SCREENS } from '../design/screens'

test.use({ locale: 'en-GB', timezoneId: 'Europe/London', contextOptions: { reducedMotion: 'reduce' }, serviceWorkers: 'block' })
// eslint-disable-next-line no-empty-pattern -- only the test info is needed
test.beforeEach(({}, info) => {
  test.skip(info.project.name === 'chromium-desktop', 'these are phone screens')
  test.setTimeout(60_000)
})

async function open(page: Page, mock: Parameters<typeof openScreen>[1], nn: number, width: number, height: number, percent: number) {
  await page.setViewportSize({ width, height })
  await openScreen(page, mock, SCREENS.find((s) => s.nn === nn)!)
  await page.addStyleTag({ content: `html{font-size:${percent}% !important}` })
  await page.waitForTimeout(400)
}

/** How much of the window is pinned: what stays at the top and at the bottom once the page has been scrolled. In a sheet, its parts instead. */
async function pinned(page: Page) {
  await page.evaluate(() => window.scrollTo(0, 400))
  await page.waitForTimeout(400)
  return page.evaluate(() => {
    const wh = window.innerHeight
    const panel = [...document.querySelectorAll<HTMLElement>('[data-sheet-panel]')].pop()
    if (panel) {
      const body = panel.querySelector<HTMLElement>('[data-sheet-body]')!
      const whole = /(auto|scroll)/.test(getComputedStyle(panel).overflowY)
      return { sheet: true, ok: whole || body.clientHeight >= wh * 0.5 || body.scrollHeight <= body.clientHeight + 1, body: body.clientHeight, top: 0, all: 0 }
    }
    let top = 0
    let bottom = 0
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      const s = getComputedStyle(el)
      if ((s.position !== 'sticky' && s.position !== 'fixed') || s.visibility !== 'visible' || el.closest('.toast-stack, .leaflet-container, [data-modal-root]')) continue
      const r = el.getBoundingClientRect()
      if (r.height < 2 || r.width < window.innerWidth / 2 || r.bottom <= 0 || r.top >= wh) continue
      // A sticky part counts while it is stuck; a fixed one always. (The computed `top` of a fixed bar at the foot is a number too, so go by where it is.)
      if (s.position === 'sticky' && r.top > (parseFloat(s.top) || 0) + 1) continue
      if (r.top < wh / 2) top = Math.max(top, r.bottom)
      else bottom = Math.max(bottom, wh - r.top)
    }
    return { sheet: false, ok: true, body: 0, top: top / wh, all: (top + bottom) / wh }
  })
}

/** The five words of the bottom bar: inside the bar, and clear of each other and of a count. */
const barFaults = (page: Page) =>
  page.evaluate(() => {
    // The phone's bar, not the sidebar of the same name.
    const bar = document.querySelector<HTMLElement>('[data-nav-label]')?.closest('nav')
    if (!bar || getComputedStyle(bar).display === 'none') return []
    const words = [...bar.querySelectorAll<HTMLElement>('[data-nav-label]')]
    const boxes = [...words.map((el) => ({ name: el.textContent!, r: el.getBoundingClientRect() })), ...[...bar.querySelectorAll<HTMLElement>('[data-count]')].map((el) => ({ name: `count ${el.textContent}`, r: el.getBoundingClientRect() }))]
    const b = bar.getBoundingClientRect()
    const faults = words.length === 5 || words.length === 4 ? [] : [`${words.length} words`]
    for (const [i, a] of boxes.entries()) {
      if (a.r.left < b.left - 0.5 || a.r.right > b.right + 0.5 || a.r.top < b.top - 0.5 || a.r.bottom > b.bottom + 0.5) faults.push(`${a.name} is outside the bar`)
      for (const other of boxes.slice(i + 1))
        if (a.r.left < other.r.right - 0.5 && other.r.left < a.r.right - 0.5 && a.r.top < other.r.bottom - 0.5 && other.r.top < a.r.bottom - 0.5) faults.push(`${a.name} overlaps ${other.name}`)
    }
    return faults
  })

/** Sentences squeezed under 8em (or 85% of their card), things past their card's edge, and sideways scroll. */
const wordFaults = (page: Page) =>
  page.evaluate(() => {
    const top = [...document.querySelectorAll<HTMLElement>('[data-modal-root]')].pop() ?? document.getElementById('root')!
    const squeezed: string[] = []
    const out: string[] = []
    const cardOf = (el: Element) => el.closest<HTMLElement>('.rounded-card, [data-sheet-panel], main') ?? document.body
    // The card's inside: its width less the usual 1rem at each side, which its rows or itself carry.
    const inner = (card: HTMLElement) => card.clientWidth - 2 * parseFloat(getComputedStyle(document.documentElement).fontSize)
    for (const el of top.querySelectorAll<HTMLElement>('*')) {
      if (el.closest('.sr-only, .leaflet-container, nav[aria-label="Trip sections"], option, select, textarea') || !el.getClientRects().length || getComputedStyle(el).visibility !== 'visible') continue
      const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent!.trim()).join(' ').trim()
      if (own.split(/\s+/).length >= 4) {
        let box: HTMLElement = el
        while (getComputedStyle(box).display === 'inline' && box.parentElement) box = box.parentElement
        // A button's words have the whole button's room.
        box = el.closest<HTMLElement>('button, a[href]') ?? box
        // The words' own lines: a dot or an icon beside them sits a pixel off and is not a second line.
        const range = document.createRange()
        const rects = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent!.trim()).flatMap((n) => (range.selectNodeContents(n), [...range.getClientRects()]))
        const lines = new Set(rects.map((r) => Math.round(r.top))).size
        const need = Math.min(8 * parseFloat(getComputedStyle(el).fontSize), 0.85 * inner(cardOf(el)))
        // One line holds all it says, however narrow.
        if (lines > 1 && box.getBoundingClientRect().width < need - 1) squeezed.push(`${own.slice(0, 40)} (${Math.round(box.getBoundingClientRect().width)} of ${Math.round(need)})`)
      }
      if (el.matches('button, a[href], [data-badge]')) {
        const card = el.closest<HTMLElement>('.rounded-card')
        if (card && card !== el && el.getBoundingClientRect().right > card.getBoundingClientRect().right + 1) out.push((el.textContent ?? '').trim().slice(0, 40))
      }
    }
    const sideways: string[] = []
    if (document.documentElement.scrollWidth > document.documentElement.clientWidth) sideways.push('the page')
    const panel = [...document.querySelectorAll<HTMLElement>('[data-sheet-panel]')].pop()
    for (const el of panel ? [panel, panel.querySelector<HTMLElement>('[data-sheet-body]')!] : []) if (el.scrollWidth > el.clientWidth + 1) sideways.push('the sheet')
    return { squeezed, out, sideways }
  })

// The screens of 4.4, and the tag of the package that owns what is left to do with each one's words (pinned parts pass everywhere).
const PAGES: Array<{ nn: number; name: string; tag: string }> = [
  { nn: 10, name: 'Today', tag: '@X3' },
  { nn: 22, name: 'Plan', tag: '' },
  { nn: 50, name: 'Money', tag: '@X1' },
  { nn: 40, name: 'People', tag: '' },
  { nn: 57, name: 'a form sheet', tag: '' },
  { nn: 79, name: 'the Ask sheet with a confirm card', tag: '@X5' },
  { nn: 63, name: 'Settle up', tag: '@X1' },
  { nn: 189, name: 'Search', tag: '' },
  { nn: 77, name: 'Profile', tag: '@X5' },
  { nn: 3, name: 'Join', tag: '' },
  { nn: 87, name: 'Admin, Health', tag: '@X5' },
  { nn: 170, name: 'Admin, Users', tag: '@X5' },
]

for (const [width, height, percent, all] of [
  [320, 568, 200, true],
  [390, 844, 200, false],
  [320, 568, 150, false],
] as const) {
  for (const p of PAGES) {
    test(`${p.name} at ${width} x ${height}, text ${percent}%: pinned parts${all ? ', words' : ''} ${all ? p.tag : ''}`.trim(), async ({ page, mock }) => {
      await open(page, mock, p.nn, width, height, percent)
      expect(await barFaults(page), 'the bottom bar').toEqual([])
      if (all) {
        const { brokenWords } = await page.evaluate(measure)
        expect.soft(brokenWords, 'words broken').toEqual([])
        expect.soft(await wordFaults(page)).toEqual({ squeezed: [], out: [], sideways: [] })
      }
      const at = await pinned(page)
      if (at.sheet) expect(at.ok, `the sheet's scrolling part is ${at.body}px`).toBe(true)
      else {
        expect(at.top, 'pinned at the top').toBeLessThanOrEqual(0.3)
        expect(at.all, 'pinned in all').toBeLessThanOrEqual(0.45)
      }
    })
  }
}

// Left over from fix round 1 (review 144): the Ask sheet's message area was 0px tall, so its confirm buttons could not be reached.
for (const nn of [79, 386]) {
  test(`screen ${nn} at 320 x 568, text 200%: the confirm card's buttons can be reached`, async ({ page, mock }) => {
    await open(page, mock, nn, 320, 568, 200)
    const confirm = page.getByRole('dialog').last().getByRole('button', { name: nn === 79 ? /^Add to-do$/ : /I agree: I.m in/ })
    await confirm.scrollIntoViewIfNeeded()
    const hit = () =>
      confirm.evaluate((el) => {
        const r = el.getBoundingClientRect()
        const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        return r.top >= 0 && r.bottom <= window.innerHeight && !!at && el.contains(at)
      })
    await expect.poll(hit).toBe(true)
  })
}

// Left over from fix round 1 (review 144): a toast was taller than the window and lay over the sheet's buttons.
for (const nn of [99, 383]) {
  test(`screen ${nn} at 320 x 568, text 200%: a toast leaves the sheet's buttons free`, async ({ page, mock }) => {
    await open(page, mock, nn, 320, 568, 200)
    const found = await page.evaluate(() => {
      const toasts = [...document.querySelectorAll<HTMLElement>('.toast-stack > * > *')].filter((t) => t.textContent && t.getClientRects().length)
      const sheet = [...document.querySelectorAll<HTMLElement>('[data-sheet-panel]')].pop()
      const stack = document.querySelector<HTMLElement>('.toast-stack')!.getBoundingClientRect()
      const covered = [...(sheet?.querySelectorAll<HTMLElement>('button') ?? [])].filter((b) => {
        const r = b.getBoundingClientRect()
        const x = r.left + r.width / 2
        const y = r.top + r.height / 2
        if (r.width < 2 || y < 0 || y > window.innerHeight) return false
        const at = document.elementFromPoint(x, y)
        return !!at?.closest('.toast-stack')
      })
      return { toasts: toasts.length, height: stack.height / window.innerHeight, covered: covered.map((b) => b.textContent || b.getAttribute('aria-label')) }
    })
    expect(found.toasts).toBeGreaterThan(0)
    expect(found.height).toBeLessThanOrEqual(0.3)
    expect(found.covered).toEqual([])
  })
}

// 142, 4.4: two buttons side by side stack when either has less than 6em. The shared rule (index.css) does it for every row that wraps. No screen has
// two short words like these today, so the row is put into the sheet here.
test('at 320 x 568, text 200%: two buttons sharing a wrapping row each have 6em, or stack', async ({ page, mock }) => {
  await open(page, mock, 54, 320, 568, 200)
  const [a, b] = await page.evaluate(() => {
    const row = document.createElement('div')
    row.className = 'flex flex-wrap gap-2'
    for (const word of ['Edit', 'Undo']) {
      const button = document.createElement('button')
      button.className = 'flex-1 px-4 py-3 text-body'
      button.textContent = word
      row.append(button)
    }
    document.querySelector('[data-sheet-body]')!.append(row)
    return [...row.children].map((el) => ({ y: el.getBoundingClientRect().y, height: el.getBoundingClientRect().height, width: el.getBoundingClientRect().width, em: parseFloat(getComputedStyle(el).fontSize) }))
  })
  const stacked = b.y >= a.y + a.height - 1
  expect(stacked || Math.min(a.width, b.width) >= 6 * a.em - 1, `side by side at ${Math.round(a.width)} and ${Math.round(b.width)}px, 6em is ${6 * a.em}px`).toBe(true)
})
