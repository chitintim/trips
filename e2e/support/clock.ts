/**
 * The date stands still; timers, requestAnimationFrame and performance.now stay the browser's own.
 *
 * Playwright's `clock.setFixedTime` also replaces every timer with one it drives itself, one real `setTimeout` at a time. Two things follow, both
 * measured with no app at all (every time in a page with a fixed clock, in WebKit and in Chromium):
 *   - 1000 callbacks queued with `setTimeout(…, 0)` take 8 s in WebKit and 5 s in Chromium, against 2 ms without it. React Query hands every
 *     answer to React that way, about 900 of them as a trip page opens, so a screen with all its data painted 6 to 12 seconds late;
 *   - a timer never fires while something that is not a timer (an answer, an event) adds timers more often than its delay.
 * So a fixed moment is set here without touching the timers. A test that has to move time on uses `clock.install` as before.
 */
import type { BrowserContext, Page } from '@playwright/test'

/** Runs in the page. Must be self-contained. */
function pin(moment: number) {
  const w = window as unknown as { Date: DateConstructor; __realDate?: DateConstructor }
  const Real = (w.__realDate ??= w.Date)
  class Pinned extends Real {
    constructor(...args: unknown[]) {
      super(...((args.length ? args : [moment]) as ConstructorParameters<DateConstructor>))
    }
    static now() {
      return moment
    }
  }
  w.Date = Pinned as DateConstructor
}

/** From now on, in the pages that are open and in every new document: it is `at`. A later call wins. */
export async function pinDate(target: Page | BrowserContext, at: Date | string | number): Promise<void> {
  const moment = new Date(at).getTime()
  await target.addInitScript(pin, moment)
  for (const page of 'pages' in target ? target.pages() : [target]) await page.evaluate(pin, moment).catch(() => {})
}

/** Runs in the page. Must be self-contained: the date starts at `moment` and then runs with the real clock. */
function move(moment: number) {
  const w = window as unknown as { Date: DateConstructor; __realDate?: DateConstructor }
  const Real = (w.__realDate ??= w.Date)
  const offset = moment - Real.now()
  class Moved extends Real {
    constructor(...args: unknown[]) {
      super(...((args.length ? args : [Real.now() + offset]) as ConstructorParameters<DateConstructor>))
    }
    static now() {
      return Real.now() + offset
    }
  }
  w.Date = Moved as DateConstructor
}

/**
 * The whole browser's clock moved to `at`, and running from there (timers stay the browser's own). For what waits on time passing: a
 * pinned date never lets supabase-js give up renewing a token.
 */
export async function moveDate(target: Page | BrowserContext, at: Date | string | number): Promise<void> {
  const moment = new Date(at).getTime()
  await target.addInitScript(move, moment)
  for (const page of 'pages' in target ? target.pages() : [target]) await page.evaluate(move, moment).catch(() => {})
}

/** Runs in the page. Must be self-contained: the real clock, `offset` milliseconds out, the same in every document (unlike `move`, which starts again). */
function shift(offset: number) {
  const w = window as unknown as { Date: DateConstructor; __realDate?: DateConstructor }
  const Real = (w.__realDate ??= w.Date)
  class Shifted extends Real {
    constructor(...args: unknown[]) {
      super(...((args.length ? args : [Real.now() + offset]) as ConstructorParameters<DateConstructor>))
    }
    static now() {
      return Real.now() + offset
    }
  }
  w.Date = Shifted as DateConstructor
}

/** For tools/clock-shift: every new document's calendar is `ms` away from the real one. A test that pins or installs a clock still has its own. */
export async function shiftDate(context: BrowserContext, ms: number): Promise<void> {
  await context.addInitScript(shift, ms)
}
