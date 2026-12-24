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
  const first = missing[0]
  const sought: [string | null, string, string | null] = typeof first === 'string' ? [null, '', first] : [first.source, first.flags, null]
  const found = await page.evaluate(bringIntoView, sought)
  if (found) {
    await page.waitForTimeout(300)
    await shootAt()
    await look()
  }
  if (missing.length) throw new Error(`${id}: in neither picture: ${missing.map((w) => `"${String(w)}"`).join(', ')}`)
}
