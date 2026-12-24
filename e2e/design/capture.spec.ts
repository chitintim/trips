/* eslint-disable @typescript-eslint/no-explicit-any -- loosely typed test data */
/**
 * Screenshots (and, for the light phone profile and the 320 wide one, measurements) of every screen in screens.ts. The backend is the mock:
 * the shared fixture fails a test if anything tries to reach a host that is not mocked.
 *
 * Every picture is taken at the screen's real size. A screen with an empty picture, an unfinished map tile or something still pulsing gets none.
 */
import fs from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../support/test'
import { SCREENS, type Screen } from './screens'
import { openScreen, readable } from './prepare'
import { forget } from './folder'
import { filledSweep, judged, measure, measureEnds } from './measure'
import { atRest, emptyPictures, hidePinned, LIVE_HOST, scrollSheet, sheetBehind, sheetOverflow, showLiveHost } from './pictures'
import { largeText } from './large'
import { picturesProve } from './prove'
import { BOTH_SETS_SCREENS, MEASUREMENTS, TEXT, SHOTS, TRIP_SET, TRIP_SET_SCREENS } from './out'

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

interface Job {
  screen: Screen
  /** One set of trip colours, said in the file's name. */
  set?: 'cool' | 'wide'
}

const JOBS: Job[] = TRIP_SET
  ? SCREENS.filter((s) => TRIP_SET_SCREENS.includes(s.nn)).map((screen) => ({ screen, set: TRIP_SET }))
  : [...SCREENS.map((screen) => ({ screen })), ...SCREENS.filter((s) => BOTH_SETS_SCREENS.includes(s.nn)).flatMap((screen) => (['cool', 'wide'] as const).map((set) => ({ screen, set })))]

for (const { screen, set } of JOBS) {
  // A phone in another zone needs a context of its own.
  if (screen.zone) {
    test.describe(screen.zone, () => {
      test.use({ timezoneId: screen.zone })
      job(screen, set)
    })
  } else job(screen, set)
}

function job(screen: Screen, set?: 'cool' | 'wide') {
  const id = `${String(screen.nn).padStart(2, '0')}-${screen.screen}-${screen.state}`
  test(`${id} ${screen.viewer}${set ? ` ${set} colours` : ''}`, async ({ page, mock }, info) => {
    const project = info.project.name
    test.skip(project === 'desktop-light' && !screen.desktop && !TRIP_SET, 'desktop shots only for the main screens')
    test.skip(!!set && project === 'iphone-320', 'tile colours are compared in pictures, and the 320 wide project takes none')
    if (project === 'iphone-large') return void (await largeText(page, mock, screen, id))
    const [profile, scheme] = project.split('-')
    // The 320 wide project only measures: no pictures, numbers in measurements/320/.
    const narrow = project === 'iphone-320'
    const steps = await openScreen(page, mock, screen, set)
    if (set) expect(await page.locator('html').getAttribute('data-trip-set')).toBe(set)

    // The words on the screen beside the pictures, for whoever cannot look at them.
    if (project === 'iphone-light' && !set) fs.writeFileSync(path.join(TEXT, `${id}--${screen.viewer}.txt`), `${screen.url}\n\n${await readable(page)}\n`)

    const base = `${id}--${screen.viewer}--${profile}-${scheme}${set ? `--${set}` : ''}`
    const entries: any[] = []
    if (!narrow) forget(SHOTS, base)
    const viewport = page.viewportSize()!
    const shoot = async (kind: 'viewport' | 'at' | 'full' | 'end') => {
      const file = `${base}${kind === 'viewport' ? '' : kind === 'at' ? `--at-${screen.state}` : `--${kind}`}.png`
      const target = path.join(SHOTS, file)
      const sheet = (await sheetOverflow(page)) !== null
      // A desktop page has a sidebar as tall as the window: make the window as tall as the page, so it reaches the end. A sheet is never stretched.
      const tall = !sheet && kind === 'full' && project === 'desktop-light' ? await page.evaluate(() => Math.min(document.documentElement.scrollHeight, 10_000)) : 0
      if (tall > viewport.height) {
        await page.setViewportSize({ width: viewport.width, height: tall })
        await page.waitForTimeout(250)
      }
      const seen = await atShot(page)
      if (!screen.busy) {
        expect(seen.loading, `${id}: a loading row was on the page when ${file} was taken`).toBe(0)
        await expect.poll(() => page.evaluate(emptyPictures), { message: `${id}: an empty picture would be in ${file}`, timeout: 5000 }).toEqual([])
      }
      const behind = sheet ? await page.evaluate(sheetBehind) : 0
      await page.screenshot({ path: target, fullPage: !sheet && kind === 'full', animations: 'disabled' })
      if (tall > viewport.height) await page.setViewportSize(viewport)
      entries.push({ sheets: seen.sheets, ...(screen.busy ? { loadingAllowed: true } : {}), file, kind, screen: screen.screen, state: screen.state, viewer: screen.viewer, profile, colourScheme: scheme, ...(set ? { tripColours: set } : {}), pixels: pngSize(target), route: screen.url, steps, ...(behind > 0 ? { sheetBehindShowsPx: behind } : {}) })
    }
    for (const name of screen.reachable ?? []) {
      const control = page.getByRole('dialog').last().getByRole('button', { name })
      await control.scrollIntoViewIfNeeded()
      await expect(control, `${id}: "${name.source}" must be reachable`).toBeInViewport({ ratio: 0.9 })
      await control.click({ trial: true })
    }
    if (screen.reachable) await page.evaluate(scrollSheet, false)
    // Signing out of the admin screens is in words and on the first screen.
    if (screen.screen === 'admin' && !screen.state.endsWith('not-available')) await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeInViewport()
    // The numbers come first: the pictures change the address a link shows. The extra colour pictures have none of their own.
    if (!set || TRIP_SET) {
      const data = { ...(await page.evaluate(measure)) } as any
      const buttons = await page.evaluate(filledSweep)
      if (!screen.busy) {
        expect(data.navFaults, `${id}: the bottom bar`).toEqual([])
        expect(data.offlineFaults, `${id}: controls that save, usable offline`).toEqual([])
      }
      data.filledButtons = judged(buttons)
      data.buttons = buttons
      const behindBars = await page.evaluate(measureEnds)
      // iPhone light at the top; dark, desktop and 320 in folders of their own.
      const folder = narrow ? '320' : project === 'iphone-dark' ? 'dark' : project === 'desktop-light' ? 'desktop' : ''
      // A tile-set run keeps its numbers apart: check.mjs reads the whole screen list only.
      const file = path.join(MEASUREMENTS, TRIP_SET ? `tiles-${TRIP_SET}` : '', folder, `${id}--${screen.viewer}.json`)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, JSON.stringify({ screen: screen.screen, state: screen.state, viewer: screen.viewer, route: screen.url, busy: screen.busy, steps, ...data, behindBars }, null, 2))
    }
    if (!narrow) {
      await page.evaluate(showLiveHost, LIVE_HOST)
      // First the screen as it opens; then, when what proves the state is further down, the same screen with that in view.
      if (!screen.keepScroll) {
        await page.evaluate(atRest)
        await page.waitForTimeout(250)
      }
      await shoot('viewport')
      await picturesProve(page, screen, id, () => shoot('at'))
      await page.evaluate(atRest)
      await page.evaluate(hidePinned, true)
      await shoot('full')
      await page.evaluate(hidePinned, false)
      if (((await sheetOverflow(page)) ?? 0) > 8) {
        await page.evaluate(scrollSheet, true)
        await shoot('end')
        await page.evaluate(scrollSheet, false)
      }
      fs.writeFileSync(path.join(SHOTS, '.index', `${base}.json`), JSON.stringify(entries))
    }
    if (mock.unhandled.length) info.annotations.push({ type: 'unmocked', description: mock.unhandled.join('; ') })
    if (mock.unhandled.length) console.log(`UNMOCKED ${id}: ${[...new Set(mock.unhandled)].join('; ')}`)
  })
}
