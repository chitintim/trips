/**
 * The accessibility faults of fix round 2 (review 161) on the expense screens: money figures and labels that large text cut off, focus that
 * landed behind a pinned foot, and focus that fell out of a sheet. Everything is measured from the page; no picture is taken.
 */
import type { Locator, Page } from '@playwright/test'
import { expect, test } from '../support/test'
import { openScreen } from '../design/prepare'
import { SCREENS } from '../design/screens'

const screen = (nn: number) => SCREENS.find((s) => s.nn === nn)!

const SIZES = [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
] as const

async function textSize(page: Page, percent: number) {
  await page.addInitScript((p) => {
    const set = () => document.documentElement?.style.setProperty('font-size', `${p}%`, 'important')
    set()
    document.addEventListener('DOMContentLoaded', set)
  }, percent)
}

/** Every run of words under `root` that some box cuts off sideways, or that runs past the window. */
function cutWords(root: Locator) {
  return root.evaluate((top) => {
    const vw = document.documentElement.clientWidth
    const out: string[] = []
    const walk = document.createTreeWalker(top, NodeFilter.SHOW_TEXT)
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const el = n.parentElement!
      // MetaText's leading dot is hung outside its box on purpose, so that no line starts with one.
      if (!n.textContent?.trim() || n.textContent.trim() === '·' || el.closest('.sr-only,[hidden],option')) continue
      const range = document.createRange()
      range.selectNodeContents(n)
      const rects = [...range.getClientRects()].filter((r) => r.width > 1)
      if (!rects.length) continue
      for (let a: Element | null = el; a && a !== document.documentElement; a = a.parentElement) {
        const x = getComputedStyle(a).overflowX
        if (x === 'auto' || x === 'scroll') break
        const box = a.getBoundingClientRect()
        const [left, right] = a === document.body ? [0, vw] : x === 'hidden' || x === 'clip' ? [box.left, box.right] : [-Infinity, Infinity]
        const over = Math.max(...rects.map((r) => Math.max(r.right - Math.min(right, vw), left - r.left)))
        if (over > 1) {
          out.push(`${n.textContent.trim().slice(0, 40)} by ${Math.round(over)}px`)
          break
        }
      }
    }
    return out
  })
}

const dayList = (page: Page) => page.getByRole('list', { name: 'Spending per day' })

test.describe('MF1: the day-by-day amounts are whole', () => {
  for (const size of SIZES)
    for (const percent of [100, 200])
      for (const nn of [126, 356])
        test(`screen ${nn} at ${size.width} and ${percent}%`, async ({ page, mock }) => {
          await page.setViewportSize(size)
          await textSize(page, percent)
          await openScreen(page, mock, screen(nn))
          await expect(dayList(page)).toBeVisible()
          // The whole sheet: the totals, the categories, the days and who paid what.
          await expect.poll(() => cutWords(sheet(page))).toEqual([])
        })

  for (const percent of [100, 200])
    test(`a very long amount in a three-letter currency at 320 and ${percent}%`, async ({ page, mock }) => {
      await page.setViewportSize(SIZES[0])
      await textSize(page, percent)
      const big = { ...screen(126) }
      await openScreen(page, mock, {
        ...big,
        words: [],
        absent: [],
        before: async (c) => {
          await big.before?.(c)
          for (const trip of c.mock.db.trips) (trip as { base_currency: string }).base_currency = 'CHF'
          for (const e of c.mock.db.expenses) Object.assign(e, { currency: 'CHF', amount: Number(e.amount) * 100_000, fx_rate: 1, base_currency_amount: Number(e.amount) * 100_000 })
        },
      })
      await expect(dayList(page)).toBeVisible()
      await expect(dayList(page)).toContainText('CHF')
      await expect.poll(() => cutWords(sheet(page))).toEqual([])
      // Every bar is drawn on one scale: the tracks are all one width.
      const widths = await dayList(page).locator('svg').evaluateAll((all) => all.map((s) => Math.round(s.getBoundingClientRect().width)))
      expect(new Set(widths).size).toBe(1)
      expect(widths[0]).toBeGreaterThan(40)
    })
})

/** Tabs through the page and names every stop that is not wholly in view: off the window, or with something else on top of any part of it. */
async function hiddenStops(page: Page, max = 90) {
  // WebKit walks past buttons on a plain Tab.
  const tab = page.context().browser()!.browserType().name() === 'webkit' ? 'Alt+Tab' : 'Tab'
  const bad: string[] = []
  const seen = new Set<string>()
  for (let i = 0; i < max; i++) {
    await page.keyboard.press(tab)
    await page.waitForTimeout(40)
    const stop = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null
      if (!el || el === document.body) return null
      if (el.matches('input[type=checkbox],input[type=radio],input[type=file]')) return null
      const b = el.getBoundingClientRect()
      const name = (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 40)
      // Told apart by the element itself, so that two chips of one name are two stops.
      const marked = el as HTMLElement & { stop?: number }
      const w = window as unknown as { stops?: number }
      marked.stop ??= w.stops = (w.stops ?? 0) + 1
      const out: string[] = []
      if (b.top < -1 || b.bottom > innerHeight + 1) out.push('off the window')
      for (const fx of [0.15, 0.5, 0.85])
        for (const fy of [0.1, 0.5, 0.9]) {
          const hit = document.elementFromPoint(b.left + b.width * fx, b.top + b.height * fy)
          if (hit && !el.contains(hit) && !hit.contains(el)) out.push(`under "${hit.textContent?.trim().slice(0, 20)}"`)
        }
      return { key: String(marked.stop), problem: out.length ? `${name} y=${Math.round(b.top)}..${Math.round(b.bottom)} ${out[0]}` : '' }
    })
    if (!stop) continue
    if (seen.has(stop.key)) break
    seen.add(stop.key)
    if (stop.problem) bad.push(stop.problem)
  }
  expect(seen.size).toBeGreaterThan(3)
  return bad
}

test.describe('MF2: the claim screens keep the focused control above the foot', () => {
  for (const size of SIZES)
    for (const percent of [100, 200])
      for (const nn of [61, 62, 315, 317])
        test(`screen ${nn} at ${size.width} and ${percent}%, forwards`, async ({ page, mock }) => {
          await page.setViewportSize(size)
          await textSize(page, percent)
          await openScreen(page, mock, screen(nn))
          expect(await hiddenStops(page)).toEqual([])
        })
})

const sheet = (page: Page) => page.getByRole('dialog').last()
const title = (page: Page, name: string) => sheet(page).getByRole('heading', { level: 2, name })

async function press(page: Page, control: Locator) {
  await control.focus()
  await page.keyboard.press('Enter')
}

/** Where the focus is: inside the top sheet or not, and on what. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement
    const top = [...document.querySelectorAll('[role=dialog]')].pop()
    return { inSheet: !!top && el !== document.body && top.contains(el), name: (el.getAttribute('aria-label') || el.textContent || '').trim() }
  })

async function newExpense(page: Page, mock: Parameters<typeof openScreen>[1]) {
  await openScreen(page, mock, screen(57))
  await sheet(page).getByRole('textbox', { name: 'Amount' }).fill('48')
  await sheet(page).getByRole('textbox', { name: 'What was it for?' }).fill('Dinner')
}

test.describe('MF3: focus stays in the Add expense sheet', () => {
  test('Itemised, then Back: the title of each step', async ({ page, mock }) => {
    await newExpense(page, mock)
    await press(page, sheet(page).getByRole('button', { name: /^Split/ }))
    await press(page, sheet(page).getByRole('button', { name: /^Itemised/ }))
    await expect(title(page, 'Itemise receipt')).toBeFocused()
    await press(page, sheet(page).getByRole('button', { name: 'Back', exact: true }))
    await expect(title(page, 'Add expense')).toBeFocused()
  })

  test('picking who paid, then the category, then the currency: back to the control that opened each', async ({ page, mock }) => {
    await newExpense(page, mock)
    const payer = sheet(page).getByRole('button', { name: /^Paid by/ })
    await press(page, payer)
    await press(page, sheet(page).getByRole('radiogroup', { name: 'Who paid?' }).getByRole('radio').nth(1))
    await expect(payer).toBeFocused()
    await expect(payer).toHaveAttribute('aria-expanded', 'false')

    const category = sheet(page).getByRole('button', { name: /^Food/ })
    await press(page, category)
    await press(page, sheet(page).getByRole('group', { name: 'Category' }).getByRole('button', { name: 'Transport' }))
    await expect(sheet(page).getByRole('button', { name: /^Transport/ })).toBeFocused()

    await press(page, sheet(page).getByRole('button', { name: /^Currency:/ }))
    await press(page, sheet(page).getByRole('button', { name: 'JPY', exact: true }))
    await expect(sheet(page).getByRole('button', { name: 'Currency: JPY' })).toBeFocused()
  })

  test('a currency found by search, and a one-tap currency', async ({ page, mock }) => {
    await newExpense(page, mock)
    await press(page, sheet(page).getByRole('button', { name: /^Currency:/ }))
    await sheet(page).getByRole('textbox', { name: 'Search currency' }).fill('CHF')
    await press(page, sheet(page).getByRole('button', { name: /^CHF/ }))
    await expect(sheet(page).getByRole('button', { name: 'Currency: CHF' })).toBeFocused()
    const quick = sheet(page).getByRole('button', { name: /^Use / }).first()
    const code = (await quick.getAttribute('aria-label'))!.slice(4)
    await press(page, quick)
    await expect(sheet(page).getByRole('button', { name: `Currency: ${code}` })).toBeFocused()
  })

  test('"Fix it" goes to the split line it opens', async ({ page, mock }) => {
    await newExpense(page, mock)
    const split = sheet(page).getByRole('button', { name: /^Split/ }).first()
    await press(page, split)
    await press(page, sheet(page).getByRole('button', { name: 'Clear' }))
    await press(page, split)
    // Tapping Add says what is missing, and the line under the amount offers the way there.
    await sheet(page).getByRole('textbox', { name: 'What was it for?' }).focus()
    await page.keyboard.press('Enter')
    await press(page, sheet(page).getByRole('button', { name: 'Fix it' }))
    expect((await focused(page)).inSheet).toBe(true)
  })
})

// One test each: a screen remembers the currency last used.
for (const nn of [58, 135, 145, 136])
  test(`screen ${nn}: the figure boxes hold their figures at 320 and 200%`, async ({ page, mock }) => {
    await openScreen(page, mock, screen(nn))
    await page.setViewportSize(SIZES[0])
    await page.evaluate(() => document.documentElement.style.setProperty('font-size', '200%', 'important'))
    // Names are left out: a long one scrolls in its box, as in any one-line box.
    const cut = () =>
      sheet(page).evaluate((d) => [...d.querySelectorAll<HTMLInputElement>('input[inputmode="decimal"]')].filter((i) => i.value && i.scrollWidth > i.clientWidth + 2).map((i) => `${i.value} ${i.scrollWidth}>${i.clientWidth}`))
    await expect.poll(cut).toEqual([])
  })

test('SF5: the "+" buttons of a claim are whole at 320 and 200%', async ({ page, mock }) => {
  await page.setViewportSize(SIZES[0])
  await textSize(page, 200)
  for (const nn of [61, 315]) {
    await openScreen(page, mock, screen(nn))
    const over = await page.getByRole('button', { name: /^One more / }).evaluateAll((all) =>
      all.map((b) => Math.round(b.getBoundingClientRect().right - b.closest('li')!.getBoundingClientRect().right)).filter((px) => px > 0)
    )
    expect(over, `screen ${nn}`).toEqual([])
  }
})

test('SF6: the colours of the sign-up picture are whole at 320 and 200%', async ({ page, mock }) => {
  await page.setViewportSize(SIZES[0])
  await textSize(page, 200)
  await openScreen(page, mock, screen(175))
  const colours = page.getByRole('button', { name: /^(Purple|Yellow)$/ })
  await expect(colours).toHaveCount(2)
  const over = await colours.evaluateAll((all) =>
    all.flatMap((button) => {
      const word = button.querySelector('span')!
      const px = Math.round(word.getBoundingClientRect().right - button.getBoundingClientRect().right)
      return px > 1 ? [`${word.textContent} by ${px}`] : []
    })
  )
  expect(over).toEqual([])
})

test('SF7: two kept expenses removed one after the other can both be put back', async ({ page, mock }) => {
  await openScreen(page, mock, screen(237))
  const rows = sheet(page).getByRole('button', { name: /^Remove / })
  const names = await rows.evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')!.slice(7)))
  expect(names.length).toBeGreaterThan(1)
  await press(page, sheet(page).getByRole('button', { name: `Remove ${names[0]}` }))
  await expect(sheet(page).getByRole('button', { name: 'Undo' })).toBeFocused()
  await press(page, sheet(page).getByRole('button', { name: `Remove ${names[1]}` }))
  const undo = sheet(page).getByRole('button', { name: 'Undo' })
  await expect(undo).toHaveCount(2)
  // Each Undo puts its own back, latest first, and the focus is on the row that returned.
  const rowOfFocus = () => page.evaluate(() => document.activeElement?.closest('li[data-kept]')?.querySelector('button[aria-label^="Remove "]')?.getAttribute('aria-label') ?? null)
  await press(page, undo.first())
  await expect.poll(rowOfFocus).toBe(`Remove ${names[1]}`)
  await press(page, undo.first())
  await expect.poll(rowOfFocus).toBe(`Remove ${names[0]}`)
})

test('SF8: with the signal lost, the scan sheet says it once', async ({ page, mock }) => {
  await page.setViewportSize(SIZES[0])
  await openScreen(page, mock, screen(246))
  await expect(sheet(page).getByText('Needs signal. What you typed is kept.')).toBeVisible()
  const spoken = await sheet(page).evaluate((d) => [...d.querySelectorAll('[role=status],[role=alert],[aria-live]')].map((e) => e.textContent!.trim()).filter((t) => /signal/i.test(t)))
  expect(spoken).toHaveLength(1)
})

/** How much of the focused control the message lies over, and whether the two could have been kept apart. */
const underMessage = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement
    const message = document.querySelector<HTMLElement>('.toast-stack')!.getBoundingClientRect()
    if (el === document.body || el.closest('.toast-stack') || !message.height) return null
    const b = el.getBoundingClientRect()
    const over = a(Math.min(b.bottom, message.bottom) - Math.max(b.top, message.top))
    function a(px: number) {
      return Math.max(0, Math.round(px))
    }
    // A control taller than what the message leaves of the window must only not be wholly under it.
    const fits = b.height <= innerHeight - message.height - 16
    return over > (fits ? 0 : b.height - 1) ? `${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 40)} under by ${over}px` : null
  })

test('SF1: a message never lies over the focused control', async ({ page, mock }) => {
  await page.setViewportSize(SIZES[0])
  await openScreen(page, mock, screen(236))
  // Large text once the message is up.
  await page.evaluate(() => document.documentElement.style.setProperty('font-size', '200%', 'important'))
  await expect(page.locator('.toast-stack')).not.toBeEmpty()
  const bad: string[] = []
  for (let i = 0; i < 14; i++) {
    await page.keyboard.press('Tab')
    await page.waitForTimeout(120)
    const under = await underMessage(page)
    if (under) bad.push(under)
  }
  expect(bad).toEqual([])
})

test('NOTE: the custom split does not scroll sideways at 320 and 200%', async ({ page, mock }) => {
  await page.setViewportSize(SIZES[0])
  await textSize(page, 200)
  await openScreen(page, mock, screen(59))
  const wide = await sheet(page).evaluate((d) => [...d.querySelectorAll<HTMLElement>('[data-sheet-body], [data-sheet-panel]')].map((e) => e.scrollWidth - e.clientWidth))
  expect(Math.max(...wide)).toBeLessThanOrEqual(0)
})

/** The same fault elsewhere: a control that is swapped, switched off or taken away by its own tap must not leave the focus on the page. */
test.describe('sweep: the focus does not fall to the page', () => {
  const inPlace = async (page: Page) =>
    page.evaluate(() => {
      const el = document.activeElement as HTMLElement
      const top = [...document.querySelectorAll('[role=dialog]')].pop()
      return el !== document.body && (!top || top.contains(el))
    })
  for (const [nn, name] of [
    [139, /^£12\.51/],
    [134, /^Use ¥23,500/],
    [145, 'Remove receipt'],
    [55, /as service$/],
    [61, "I wasn't there"],
    [61, "That's everything"],
    [62, 'Start again'],
    [317, /^One fewer Gyoza plate/],
    [317, 'Save my items'],
  ] as const)
    test(`screen ${nn}, ${String(name)}`, async ({ page, mock }) => {
      await openScreen(page, mock, screen(nn))
      const control = ((await page.getByRole('dialog').count()) ? sheet(page) : page.locator('body')).getByRole('button', { name }).first()
      await press(page, control)
      // Until the control is gone or off, and a moment for the answer to be drawn.
      await page.waitForTimeout(1200)
      expect(await inPlace(page)).toBe(true)
    })

  test('"Change the rate" by keyboard: into the box that takes its place', async ({ page, mock }) => {
    await openScreen(page, mock, screen(145))
    await press(page, sheet(page).getByRole('button', { name: 'Change the rate' }))
    await expect(sheet(page).getByRole('textbox', { name: 'Your rate (optional)' })).toBeFocused()
  })
})
