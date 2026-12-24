/** Dark mode: every piece of text on the main screens has enough contrast (4.5:1, or 3:1 for large text), measured from computed styles. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, duringTrip, ID, type Who } from '../support/test'
import { openAddExpense, openDayGroups } from '../support/app'
import type { MockBackend } from '../support/mock'

test.use({ colorScheme: 'dark' })

const T = `/${ID.tripPlan}`

/** Text below the limit, as "ratio text (colour on background)". Colours are resolved and composited by a canvas, so oklch and alpha are handled. */
async function lowContrast(page: Page): Promise<{ measured: number; low: string[] }> {
  // Entrance animations fade text in: judge the settled screen.
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(600)
  return page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    const paint = (colour: string, alpha = 1) => {
      ctx.globalAlpha = alpha
      ctx.fillStyle = colour
      ctx.fillRect(0, 0, 1, 1)
    }
    const read = () => Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3))
    const lum = ([r, g, b]: number[]) => {
      const f = (c: number) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4)
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
    }
    const top = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].pop()
    const root: HTMLElement = top ?? document.body
    const out = new Set<string>()
    let measured = 0
    for (const el of root.querySelectorAll<HTMLElement>('*')) {
      const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent!.trim()).join(' ').trim()
      // Only real words: emoji and symbols carry no contrast requirement of their own.
      if (!own || !/[\p{L}\p{N}]/u.test(own)) continue
      const style = getComputedStyle(el)
      const box = el.getBoundingClientRect()
      if (style.visibility !== 'visible' || box.width < 2 || box.height < 2 || el.closest('[aria-hidden="true"], .sr-only, :disabled, [aria-disabled="true"]')) continue
      const chain: HTMLElement[] = []
      for (let n: HTMLElement | null = el; n; n = n.parentElement) chain.unshift(n)
      paint('#000')
      let opacity = 1
      for (const n of chain) {
        const s = getComputedStyle(n)
        opacity *= Number(s.opacity)
        paint(s.backgroundColor, opacity)
      }
      const bg = read()
      if (opacity === 0) continue
      paint(style.color, opacity)
      measured++
      const fg = read()
      const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x)
      const ratio = (a + 0.05) / (b + 0.05)
      const size = parseFloat(style.fontSize)
      const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700)
      if (ratio < (large ? 3 : 4.5)) out.add(`${ratio.toFixed(2)} "${own.slice(0, 50)}" ${size}px rgb(${fg}) on rgb(${bg})`)
    }
    return { measured, low: [...out] }
  })
}

const dialog = (page: Page) => page.getByRole('dialog').last()

interface Extra {
  /** Changes the data or the clock before the page loads. */
  before?: (page: Page, mock: MockBackend) => void | Promise<void>
  /** A short sheet or screen has little to read. */
  atLeast?: number
}

const screens: Array<[string, Who, string, (page: Page) => Promise<void>, Extra?]> = [
  ['Today (organiser)', 'organiser', T, async (p) => expect(p.getByRole('region', { name: 'Your to-dos' })).toBeVisible()],
  ['Today (not replied)', 'nora', T, async (p) => expect(p.getByText(/Are you coming/i).first()).toBeVisible()],
  ['Today (finished trip)', 'participant', `/${ID.tripDone}`, async (p) => expect(p.getByRole('heading', { name: 'Harbour Settled' })).toBeVisible()],
  ['Money', 'organiser', `${T}/money`, openDayGroups],
  ['Money (settled)', 'participant', `/${ID.tripDone}/money`, openDayGroups],
  ['People (organiser)', 'organiser', `${T}/people`, async (p) => expect(p.getByText('Gina Going').first()).toBeVisible()],
  ['People (member)', 'participant', `${T}/people`, async (p) => expect(p.getByText('Gina Going').first()).toBeVisible()],
  ['reply chooser', 'nora', `${T}?open=rsvp`, async (p) => expect(p.getByRole('dialog')).toBeVisible()],
  ['Your trips', 'participant', '/', async (p) => expect(p.getByText('Alpine Planning').first()).toBeVisible()],
  ['Settle up', 'participant', `${T}/money?tab=settle-up`, async (p) => expect(dialog(p)).toBeVisible()],
  [
    'Today (on the trip)',
    'participant',
    T,
    async (p) => expect(p.getByText(/Day 2 of 8/).first()).toBeVisible(),
    { before: duringTrip },
  ],
  [
    'the Add sheet',
    'organiser',
    T,
    async (p) => {
      await p.getByRole('button', { name: 'Add', exact: true }).filter({ visible: true }).first().click()
      await expect(p.getByRole('dialog', { name: 'Add' })).toBeVisible()
    },
  ],
  [
    'a form with something missing (incomplete)',
    'organiser',
    `${T}/money`,
    async (p) => {
      await openAddExpense(p)
      await expect(dialog(p).locator('button[type="submit"][data-incomplete]')).toBeEnabled()
    },
  ],
  [
    'a question',
    'participant',
    `${T}?open=question:${ID.qStay}`,
    async (p) => expect(dialog(p).getByText('Lodge by the lifts').first()).toBeVisible(),
    // Answered already, so the link opens the question itself and not the answer flow.
    { before: (_page, mock) => void mock.db.option_votes.push({ ...mock.db.option_votes[0], id: 'vote-pat', option_id: ID.optA, user_id: ID.pat }) },
  ],
]

for (const [name, who, path, ready, extra = {}] of screens) {
  test(`${name}: text contrast in dark mode`, async ({ page, mock }) => {
    await extra.before?.(page, mock)
    await signIn(page, mock, who)
    // A free place, so someone who has not replied is still asked.
    mock.db.trips[0].capacity_limit = 10
    await page.goto(path)
    await ready(page)
    expect(await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(true)
    const { measured, low } = await lowContrast(page)
    expect(measured, 'pieces of text measured').toBeGreaterThan(extra.atLeast ?? 8)
    expect(low).toEqual([])
  })
}
