/** Large text: every screen at 320 by 568 with text twice the size, as it opens and after 300px of scrolling. Pictures only. */
import fs from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { openScreen } from './prepare'
import { forget } from './folder'
import { atRest, LIVE_HOST, showLiveHost } from './pictures'
import { SHOTS } from './out'
import type { MockBackend } from '../support/mock'
import type { Screen } from './screens'

/** Scrolls the top sheet, or the page with no sheet, down by this much. Says how far it really moved. */
function scrollDown(by: number): number {
  const d = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].pop()
  if (!d) {
    const before = window.scrollY
    window.scrollBy(0, by)
    return window.scrollY - before
  }
  let moved = 0
  for (const el of [d, ...d.querySelectorAll<HTMLElement>('*')]) {
    if (!/(auto|scroll)/.test(getComputedStyle(el).overflowY)) continue
    const before = el.scrollTop
    el.scrollTop = before + by
    moved = Math.max(moved, el.scrollTop - before)
  }
  return moved
}

export async function largeText(page: Page, mock: MockBackend, screen: Screen, id: string) {
  const steps = await openScreen(page, mock, { ...screen, textSize: undefined })
  // Set after the steps: they are written for the usual size.
  await page.setViewportSize({ width: 320, height: 568 })
  await page.addStyleTag({ content: 'html{font-size:200% !important}' })
  await page.waitForTimeout(400)
  await page.evaluate(showLiveHost, LIVE_HOST)
  const base = `${id}--${screen.viewer}--large-light`
  forget(SHOTS, base)
  const entries: unknown[] = []
  const shoot = async (kind: 'viewport' | 'scroll300') => {
    const file = `${base}${kind === 'viewport' ? '' : `--${kind}`}.png`
    const target = path.join(SHOTS, file)
    await page.screenshot({ path: target, animations: 'disabled' })
    const b = fs.readFileSync(target)
    entries.push({ file, kind, screen: screen.screen, state: screen.state, viewer: screen.viewer, profile: 'large', colourScheme: 'light', pixels: { width: b.readUInt32BE(16), height: b.readUInt32BE(20), bytes: b.length }, route: screen.url, steps })
  }
  await page.evaluate(atRest)
  await page.waitForTimeout(200)
  await shoot('viewport')
  if ((await page.evaluate(scrollDown, 300)) > 8) {
    await page.waitForTimeout(200)
    await shoot('scroll300')
  }
  fs.writeFileSync(path.join(SHOTS, '.index', `${base}.json`), JSON.stringify(entries))
}
