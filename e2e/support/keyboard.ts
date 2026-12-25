/**
 * The Tab key in a browser test. WebKit on a Mac walks past buttons and links on a plain Tab (Option-Tab reaches them), so a loop of plain Tabs there
 * moves between text fields only, or nowhere, and every check inside it passes on nothing. Every test that tabs goes through here, and says how far
 * the keyboard has to get for its check to mean anything.
 */
import { expect, type Locator, type Page } from '@playwright/test'

export const tabKey = (page: Page, back = false) =>
  `${page.context().browser()!.browserType().name() === 'webkit' && process.platform === 'darwin' ? 'Alt+' : ''}${back ? 'Shift+' : ''}Tab`

/**
 * Waits for the page to come to rest around what has the focus. WebKit scrolls to what takes the focus on a later turn of the page, so a look made
 * straight after the key can be at where it was before the scroll.
 */
export const atRest = (page: Page) =>
  page.evaluate(async () => {
    const turn = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done, 0)))
    const where = () => {
      const r = document.activeElement?.getBoundingClientRect()
      return `${scrollY} ${Math.round(r?.top ?? 0)} ${Math.round(r?.left ?? 0)}`
    }
    for (let last = '', same = 0, n = 0; same < 4 && n < 120; n++) {
      await turn()
      same = where() === last ? same + 1 : 0
      last = where()
    }
  })

/** One press of Tab (of Shift+Tab with `back`), and the page at rest after it. */
export async function pressTab(page: Page, back = false) {
  await page.keyboard.press(tabKey(page, back))
  await atRest(page)
}

/** What is wrong with the focused control, looked at again for up to two seconds: only what stays wrong once the page has stopped moving counts. */
export async function whatStaysWrong(page: Page, look: () => Promise<string | null>) {
  let bad = await look()
  for (const end = Date.now() + 2000; bad && Date.now() < end; bad = await look()) await page.waitForTimeout(100)
  return bad
}

/** The number of the control that has the focus, the same number each time it comes back; 0 when nothing has it, or what has it is outside `within`. */
const stop = (page: Page, within: string | null) =>
  page.evaluate((within) => {
    const el = document.activeElement as (HTMLElement & { tabStop?: number }) | null
    if (!el || el === document.body || el === document.documentElement || (within && !el.closest(within))) return 0
    const w = window as unknown as { tabStops?: number }
    return (el.tabStop ??= w.tabStops = (w.tabStops ?? 0) + 1)
  }, within)

/**
 * Presses Tab up to `presses` times, calls `look` at each control reached, and fails unless the focus got to at least `atLeast` different controls.
 * `within` counts only controls inside that selector. `oneRound` ends at the first control that comes round again.
 */
export async function tabThrough(page: Page, { presses, atLeast, within = null, oneRound = false, back = false, look }: { presses: number; atLeast: number; within?: string | null; oneRound?: boolean; back?: boolean; look?: (press: number) => Promise<void> }) {
  const reached = new Set<number>()
  for (let i = 0; i < presses; i++) {
    await pressTab(page, back)
    const at = await stop(page, within)
    if (at && oneRound && reached.has(at)) break
    if (at) reached.add(at)
    await look?.(i)
  }
  expect(reached.size, 'different controls the keyboard reached').toBeGreaterThanOrEqual(atLeast)
  return reached.size
}

/** Presses Tab until `target` has the focus, and fails if it never does. Returns how many presses that took. */
export async function tabTo(page: Page, target: Locator, presses = 30) {
  let pressed = 0
  while (pressed < presses && !(await target.evaluate((el) => el === document.activeElement))) {
    await pressTab(page)
    pressed++
  }
  await expect(target, `reached with the keyboard in ${presses} presses`).toBeFocused()
  return pressed
}
