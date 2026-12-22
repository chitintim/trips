/* eslint-disable @typescript-eslint/no-explicit-any -- loosely typed test data */
/**
 * Screenshots (and, for the light phone profile and the 320 wide one, measurements) of every screen in screens.ts. The backend is the mock:
 * the shared fixture fails a test if anything tries to reach a host that is not mocked.
 */
import fs from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../support/test'
import { SCREENS } from './screens'
import { openScreen } from './prepare'
import { measure, measureEnds } from './measure'
import { MEASUREMENTS, SHOTS, TRIP_SET, TRIP_SET_SCREENS } from './out'

/** How much taller the viewport must be for an open sheet to show all of its contents. */
const sheetOverflow = (page: Page) =>
  page.evaluate(() => {
    const d = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].pop()
    if (!d) return null
    return Math.max(0, ...[d, ...d.querySelectorAll<HTMLElement>('*')].filter((el) => /(auto|scroll)/.test(getComputedStyle(el).overflowY)).map((el) => el.scrollHeight - el.clientHeight))
  })

/** What the page shows at the moment of a picture: loading rows or words still there, and the sheets open (top one last), by name. */
const atShot = (page: Page) =>
  page.evaluate(() => {
    const shown = (el: Element) => el.getClientRects().length > 0 && !el.closest('.sr-only')
    const words = [...document.querySelectorAll('body *')].filter((el) => shown(el) && [...el.childNodes].some((n) => n.nodeType === 3 && /^\s*Loading(…|\.\.\.)\s*$/.test(n.textContent ?? '')))
    const rows = [...document.querySelectorAll('[role="status"][aria-label="Loading"], [data-skeleton]')].filter(shown)
    const sheets = [...document.querySelectorAll('[role="dialog"]')].map(
      (d) => d.getAttribute('aria-label') ?? document.getElementById(d.getAttribute('aria-labelledby') ?? '')?.textContent ?? d.querySelector('h1, h2, h3')?.textContent ?? '(unnamed)'
    )
    return { loading: rows.length + words.length, sheets }
  })

const pngSize = (file: string) => {
  const b = fs.readFileSync(file)
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), bytes: b.length }
}

for (const screen of TRIP_SET ? SCREENS.filter((s) => TRIP_SET_SCREENS.includes(s.nn)) : SCREENS) {
  const id = `${String(screen.nn).padStart(2, '0')}-${screen.screen}-${screen.state}`
  test(`${id} ${screen.viewer}`, async ({ page, mock }, info) => {
    const project = info.project.name
    test.skip(project === 'desktop-light' && !screen.desktop && !TRIP_SET, 'desktop shots only for the main screens')
    test.skip(!!TRIP_SET && project === 'iphone-320', 'tile colours are compared in pictures, and the 320 wide project takes none')
    const [profile, scheme] = project.split('-')
    // The 320 wide project only measures: no pictures, numbers in measurements/320/.
    const narrow = project === 'iphone-320'
    const steps = await openScreen(page, mock, screen)

    const base = `${id}--${screen.viewer}--${profile}-${scheme}${TRIP_SET ? `--${TRIP_SET}` : ''}`
    const entries: any[] = []
    const viewport = page.viewportSize()!
    const shoot = async (kind: 'viewport' | 'full') => {
      const file = `${base}${kind === 'full' ? '--full' : ''}.png`
      const target = path.join(SHOTS, file)
      const overflow = kind === 'full' ? await sheetOverflow(page) : null
      let seen = await atShot(page)
      let cutOff = 0
      if (overflow === null) {
        // A desktop page has a sidebar as tall as the window: make the window as tall as the page, so it reaches the end.
        const tall = kind === 'full' && project === 'desktop-light' ? await page.evaluate(() => Math.min(document.documentElement.scrollHeight, 10_000)) : 0
        if (tall > viewport.height) {
          await page.setViewportSize({ width: viewport.width, height: tall })
          await page.waitForTimeout(250)
        }
        seen = await atShot(page)
        await page.screenshot({ path: target, fullPage: kind === 'full', animations: 'disabled' })
        if (tall > viewport.height) await page.setViewportSize(viewport)
      } else {
        // A sheet scrolls inside itself: a taller window shows all of it.
        // The sheet's height is a share of the window's, so it can take more than one go.
        let height = viewport.height
        for (let left = overflow, i = 0; left > 0 && i < 4; i++, left = (await sheetOverflow(page)) ?? 0) {
          height = Math.min(height + Math.ceil(left * 1.15), 10_000)
          await page.setViewportSize({ width: viewport.width, height })
          await page.waitForTimeout(250)
        }
        cutOff = (await sheetOverflow(page)) ?? 0
        seen = await atShot(page)
        await page.screenshot({ path: target, animations: 'disabled' })
        if (overflow > 0) await page.setViewportSize(viewport)
      }
      if (!screen.busy) expect(seen.loading, `${id}: a loading row was on the page when ${file} was taken`).toBe(0)
      entries.push({ sheets: seen.sheets, ...(screen.busy ? { loadingAllowed: true } : {}), file, kind, screen: screen.screen, state: screen.state, viewer: screen.viewer, profile, colourScheme: scheme, pixels: pngSize(target), route: screen.url, steps, ...(cutOff > 8 ? { sheetCutOffPx: cutOff } : {}) })
    }
    if (!narrow) await shoot('viewport')
    // Measured before the full-page shot, which may resize the window.
    if (project !== 'iphone-320' || narrow) {
      const data = await page.evaluate(measure)
      const behindBars = await page.evaluate(measureEnds)
      // iPhone light at the top; dark, desktop and 320 in folders of their own.
      const folder = narrow ? '320' : project === 'iphone-dark' ? 'dark' : project === 'desktop-light' ? 'desktop' : ''
      // A tile-set run keeps its numbers apart: check.mjs reads the whole screen list only.
      const file = path.join(MEASUREMENTS, TRIP_SET ? `tiles-${TRIP_SET}` : '', folder, `${id}--${screen.viewer}.json`)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, JSON.stringify({ screen: screen.screen, state: screen.state, viewer: screen.viewer, route: screen.url, busy: screen.busy, steps, ...data, behindBars }, null, 2))
    }
    if (!narrow) {
      await shoot('full')
      fs.writeFileSync(path.join(SHOTS, '.index', `${base}.json`), JSON.stringify(entries))
    }
    if (mock.unhandled.length) info.annotations.push({ type: 'unmocked', description: mock.unhandled.join('; ') })
    if (mock.unhandled.length) console.log(`UNMOCKED ${id}: ${[...new Set(mock.unhandled)].join('; ')}`)
  })
}
