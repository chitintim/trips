/** "The words that prove the state are in the picture": the rule, on its own so that a test can break it. */
import type { Page } from '@playwright/test'
import { bringIntoView, holds, wordsInWindow } from './pictures'
import type { Screen } from './screens'

/** What a screen's pictures have to show: its own `shows`, else all the words asked of it. */
export const proof = (screen: Screen) => screen.shows ?? screen.words ?? []

/**
 * Called just after the first picture. What it does not show is brought into view and pictured (`shootAt`, the `--at-` picture); what neither shows
 * fails the capture.
 */
export async function picturesProve(page: Page, screen: Screen, id: string, shootAt: () => Promise<void>) {
  if (screen.busy) return
  let missing = proof(screen).filter(() => true)
  const look = async () => {
    const seen = await page.evaluate(wordsInWindow)
    missing = missing.filter((word) => !holds(seen, word))
  }
  await look()
  if (!missing.length) return
  // One `--at-` picture: scroll to whichever missing words bring the most of the rest into the window with them.
  let found = false
  let best: { sought: [string | null, string, string | null]; left: number } | null = null
  for (const word of missing) {
    const sought: [string | null, string, string | null] = typeof word === 'string' ? [null, '', word] : [word.source, word.flags, null]
    if (!(await page.evaluate(bringIntoView, sought))) continue
    await page.waitForTimeout(200)
    const seen = await page.evaluate(wordsInWindow)
    const left = missing.filter((w) => !holds(seen, w)).length
    if (!best || left < best.left) best = { sought, left }
    if (!left) break
  }
  if (best) {
    found = await page.evaluate(bringIntoView, best.sought)
    await page.waitForTimeout(300)
    await shootAt()
    await look()
  }
  if (missing.length) throw new Error(`${id}: in neither picture: ${missing.map((w) => `"${String(w)}"`).join(', ')}\nLast window (found: ${found}): ${(await page.evaluate(wordsInWindow)).slice(0, 700)}`)
}
